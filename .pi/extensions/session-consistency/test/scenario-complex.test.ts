import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createCtx, createHarness, editEvents, readEvent, writeEvents } from "./harness.ts";
import { PANEL_KEY, STATUS_KEY } from "../types.ts";

/** 一次跨会话的长流程：读 → 写 → 回滚 → 退出 → 外部改动 → 恢复 → 重读 → 冲突回滚 */
test("综合场景：跨会话读写、外部改动、重读与冲突回滚", async () => {
	const dir = mkdtempSync(join(tmpdir(), "consistency-scenario-"));
	try {
		const handoff = join(dir, "handoff.txt");
		const notes = join(dir, "notes.md");
		const demo = join(dir, "demo.txt");
		writeFileSync(handoff, "alpha\n", "utf8");
		writeFileSync(notes, "n1\nn2\n", "utf8");
		writeFileSync(demo, "a\nb\nc\n", "utf8");

		// ---------- 会话一：读两个文件，修改 demo.txt，新建 note.md ----------
		const h1 = createHarness();
		const c1 = createCtx(dir, [], { value: true });
		await h1.emit("session_start", { type: "session_start", reason: "startup" }, c1.ctx);
		await h1.emit("tool_result", readEvent("handoff.txt"), c1.ctx);
		await h1.emit("tool_result", readEvent("notes.md"), c1.ctx);

		const edit = editEvents("demo.txt", "a\nb\nc\n", "a\nB\nc\n");
		await h1.emit("tool_call", edit.call, c1.ctx);
		writeFileSync(demo, "a\nB\nc\n", "utf8");
		await h1.emit("tool_result", edit.result, c1.ctx);
		assert.equal(c1.statuses.get(STATUS_KEY), "写入 1 文件 +1 −1 · 已读变化 0");

		const created = writeEvents("note.md", "temp\n");
		await h1.emit("tool_call", created.call, c1.ctx);
		writeFileSync(join(dir, "note.md"), "temp\n", "utf8");
		await h1.emit("tool_result", created.result, c1.ctx);
		assert.equal(c1.statuses.get(STATUS_KEY), "写入 2 文件 +2 −1 · 已读变化 0");

		// 两次回滚：先删新建的 note.md，再撤回 demo.txt 的修改
		const undo1 = h1.commands.get("undo");
		assert.ok(undo1);
		await undo1({}, c1.ctx);
		assert.equal(c1.statuses.get(STATUS_KEY), "写入 1 文件 +1 −1 · 已读变化 0");
		assert.match(c1.notes[c1.notes.length - 1], /已回滚 note\.md（\+1 −0）/);
		await undo1({}, c1.ctx);
		assert.equal(c1.statuses.get(STATUS_KEY), "写入 0 文件 +0 −0 · 已读变化 0");
		assert.equal(readFileSync(demo, "utf8"), "a\nb\nc\n");
		assert.equal(readFileSync(notes, "utf8"), "n1\nn2\n");

		// ---------- 会话外改动：handoff 改了内容，notes 被删除 ----------
		writeFileSync(handoff, "bravo\n", "utf8");
		rmSync(notes);

		// ---------- 会话二（-c 恢复）：读指纹来自会话条目 ----------
		const entries = h1.appended.map((item) => ({ type: "custom", customType: item.customType, data: item.data }));
		const h2 = createHarness();
		const answer = { value: false };
		const c2 = createCtx(dir, entries, answer);
		await h2.emit("session_start", { type: "session_start", reason: "startup" }, c2.ctx);

		assert.equal(c2.statuses.get(STATUS_KEY), "写入 0 文件 +0 −0 · 已读变化 2");
		const panel = String(c2.widgets.get(PANEL_KEY) ?? "");
		assert.match(panel, /handoff\.txt/);
		assert.match(panel, /notes\.md/);
		assert.match(panel, /已读文件已删除/);

		// 下一轮对话前，扩展自动把重读提醒交给模型
		const beforeResults = await h2.emit(
			"before_agent_start",
			{ type: "before_agent_start", prompt: "继续上次的事" },
			c2.ctx,
		);
		const injected = beforeResults.find(
			(item): item is { message: { content: string } } =>
				Boolean(item && typeof item === "object" && "message" in item),
		);
		assert.ok(injected, "应当注入一条重读提醒");
		assert.match(injected.message.content, /handoff\.txt/);
		assert.match(injected.message.content, /notes\.md/);

		// 模型重新读取 handoff.txt：只剩 notes.md 仍是“已删除”
		await h2.emit("tool_result", readEvent("handoff.txt"), c2.ctx);
		assert.equal(c2.statuses.get(STATUS_KEY), "写入 0 文件 +0 −0 · 已读变化 1");

		// /refresh：只把 notes.md（已删除）交给模型重读
		const refresh = h2.commands.get("refresh");
		assert.ok(refresh);
		await refresh({}, c2.ctx);
		assert.equal(h2.sentUserMessages.length, 1);
		const refreshText = String(h2.sentUserMessages[0].content);
		assert.match(refreshText, /notes\.md/);
		assert.match(refreshText, /已删除/);
		assert.doesNotMatch(refreshText, /handoff\.txt/);

		// 刚发过 /refresh 的下一轮不再重复注入提醒
		const afterResults = await h2.emit(
			"before_agent_start",
			{ type: "before_agent_start", prompt: "继续" },
			c2.ctx,
		);
		assert.equal(afterResults.some((item) => Boolean(item)), false);

		// ---------- 会话二的写入 + 外部改动 + 冲突回滚 ----------
		const edit2 = editEvents("demo.txt", "a\nb\nc\n", "a\nB2\nc\n");
		await h2.emit("tool_call", edit2.call, c2.ctx);
		writeFileSync(demo, "a\nB2\nc\n", "utf8");
		await h2.emit("tool_result", edit2.result, c2.ctx);
		writeFileSync(demo, "a\nX\nc\n", "utf8"); // 外部又改了一次，形成冲突

		const undo2 = h2.commands.get("undo");
		assert.ok(undo2);
		await undo2({}, c2.ctx);
		assert.equal(readFileSync(demo, "utf8"), "a\nX\nc\n", "拒绝回滚时文件保持外部内容");
		assert.match(c2.notes[c2.notes.length - 1], /已取消回滚/);

		answer.value = true;
		await undo2({}, c2.ctx);
		assert.equal(readFileSync(demo, "utf8"), "a\nb\nc\n", "确认后回到写入前内容");
		assert.ok(
			c2.notes.some((note) => /已回滚 demo\.txt/.test(note)),
			"应提示已回滚 demo.txt",
		);
		assert.equal(c2.statuses.get(STATUS_KEY), "写入 0 文件 +0 −0 · 已读变化 1");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
