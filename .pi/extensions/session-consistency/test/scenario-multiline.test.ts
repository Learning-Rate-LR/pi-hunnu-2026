import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createCtx, createHarness, readEvent, writeEvents } from "./harness.ts";
import { STATUS_KEY } from "../types.ts";

/** 多行改动 + 多次回滚 */
test("多行改动：write 改两行加一行、edit 改两行，连续五次 /undo", async () => {
	const dir = mkdtempSync(join(tmpdir(), "consistency-multiline-"));
	try {
		const config = join(dir, "config.txt");
		const demo = join(dir, "demo.txt");
		const configBefore = "host=localhost\nport=8080\ntimeout=30\nretries=3\ndebug=false\n";
		const demoBefore = "第一行\n第二行\n第三行\n";
		writeFileSync(config, configBefore, "utf8");
		writeFileSync(demo, demoBefore, "utf8");

		const harness = createHarness();
		const { ctx, statuses, notes } = createCtx(dir, [], { value: true });
		await harness.emit("session_start", { type: "session_start", reason: "startup" }, ctx);

		// 1) write 整文件：2 行改 + 1 行新增 => +3 −2
		const cfgContent = "host=localhost\nport=9090\ntimeout=60\nretries=3\ndebug=false\nproxy=http://localhost:3128\n";
		const cfg = writeEvents("config.txt", cfgContent);
		await harness.emit("tool_call", cfg.call, ctx);
		writeFileSync(config, cfgContent, "utf8");
		await harness.emit("tool_result", cfg.result, ctx);
		assert.equal(statuses.get(STATUS_KEY), "写入 1 文件 +3 −2 · 已读变化 0");

		// 2) 新建两个文件
		for (const name of ["tmp1.md", "tmp2.md"]) {
			const ev = writeEvents(name, "temp\n");
			await harness.emit("tool_call", ev.call, ctx);
			writeFileSync(join(dir, name), "temp\n", "utf8");
			await harness.emit("tool_result", ev.result, ctx);
		}
		assert.equal(statuses.get(STATUS_KEY), "写入 3 文件 +5 −2 · 已读变化 0");

		// 3) 一次 edit 两处替换 => +2 −2
		const edit = {
			call: { type: "tool_call", toolName: "edit", toolCallId: "e1", input: { path: "demo.txt" } },
			result: {
				type: "tool_result",
				toolName: "edit",
				toolCallId: "e1",
				input: {
					path: "demo.txt",
					edits: [
						{ oldText: "第二行", newText: "第二行-改A" },
						{ oldText: "第三行", newText: "第三行-改B" },
					],
				},
				isError: false,
				result: "",
			},
		};
		await harness.emit("tool_call", edit.call, ctx);
		writeFileSync(demo, "第一行\n第二行-改A\n第三行-改B\n", "utf8");
		await harness.emit("tool_result", edit.result, ctx);
		assert.equal(statuses.get(STATUS_KEY), "写入 4 文件 +7 −4 · 已读变化 0");

		const undo = harness.commands.get("undo");
		assert.ok(undo);

		// undo 1：最近一次是 demo 的两处替换，两行一起恢复
		await undo({}, ctx);
		assert.equal(readFileSync(demo, "utf8"), demoBefore);
		assert.equal(statuses.get(STATUS_KEY), "写入 3 文件 +5 −2 · 已读变化 0");

		// undo 2：删 tmp2
		await undo({}, ctx);
		assert.equal(existsSync(join(dir, "tmp2.md")), false);
		assert.equal(statuses.get(STATUS_KEY), "写入 2 文件 +4 −2 · 已读变化 0");

		// undo 3：删 tmp1
		await undo({}, ctx);
		assert.equal(existsSync(join(dir, "tmp1.md")), false);
		assert.equal(statuses.get(STATUS_KEY), "写入 1 文件 +3 −2 · 已读变化 0");

		// undo 4：config 恢复为 5 行
		await undo({}, ctx);
		assert.equal(readFileSync(config, "utf8"), configBefore);
		assert.equal(statuses.get(STATUS_KEY), "写入 0 文件 +0 −0 · 已读变化 0");

		// undo 5：无可回滚
		await undo({}, ctx);
		assert.ok(notes.some((note) => note.includes("本会话没有可回滚的写入记录")));
		assert.equal(statuses.get(STATUS_KEY), "写入 0 文件 +0 −0 · 已读变化 0");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

/** 连续三次刷新：有目标 → 无目标 → 第二轮外部改动后再有目标 */
test("多次重读：/refresh 有目标、无目标，再次外部改动后自动提醒", async () => {
	const dir = mkdtempSync(join(tmpdir(), "consistency-reread-"));
	try {
		const handoff = join(dir, "handoff.txt");
		const notes = join(dir, "notes.md");
		writeFileSync(handoff, "alpha\n", "utf8");
		writeFileSync(notes, "n1\nn2\nn3\n", "utf8");

		const h1 = createHarness();
		const c1 = createCtx(dir, [], { value: true });
		await h1.emit("session_start", { type: "session_start", reason: "startup" }, c1.ctx);
		await h1.emit("tool_result", readEvent("handoff.txt"), c1.ctx);
		await h1.emit("tool_result", readEvent("notes.md"), c1.ctx);

		// 外部改 handoff，并把 notes 删掉
		writeFileSync(handoff, "bravo\n", "utf8");
		rmSync(notes);

		const entries = h1.appended.map((item) => ({ type: "custom", customType: item.customType, data: item.data }));
		const h2 = createHarness();
		const { ctx, statuses, notes: msgs } = createCtx(dir, entries, { value: false });
		await h2.emit("session_start", { type: "session_start", reason: "startup" }, ctx);
		assert.equal(statuses.get(STATUS_KEY), "写入 0 文件 +0 −0 · 已读变化 2");

		const refresh = h2.commands.get("refresh");
		assert.ok(refresh);

		// /refresh #1：两个目标（handoff 修改、notes 已删除）
		await refresh({}, ctx);
		assert.equal(h2.sentUserMessages.length, 1);
		assert.match(String(h2.sentUserMessages[0].content), /handoff\.txt/);
		assert.match(String(h2.sentUserMessages[0].content), /notes\.md/);
		assert.match(String(h2.sentUserMessages[0].content), /已删除/);

		// 重读请求发出后进入下一轮：这一轮不再重复注入提醒
		const firstRound = await h2.emit("before_agent_start", { type: "before_agent_start", prompt: "继续" }, ctx);
		assert.equal(firstRound.some((item) => Boolean(item)), false);

		// 模型重读 handoff（notes 仍然已删除）
		await h2.emit("tool_result", readEvent("handoff.txt"), ctx);
		assert.equal(statuses.get(STATUS_KEY), "写入 0 文件 +0 −0 · 已读变化 1");

		// 重建 notes（内容与最初一致）
		writeFileSync(notes, "n1\nn2\nn3\n", "utf8");

		// /refresh #2：无目标
		await refresh({}, ctx);
		assert.equal(h2.sentUserMessages.length, 1, "无目标时不应再发送消息");
		assert.equal(statuses.get(STATUS_KEY), "写入 0 文件 +0 −0 · 已读变化 0");
		assert.ok(msgs.some((m) => m.includes("没有需要重新读取的变化文件")));

		// 第二轮外部改动 → before_agent_start 自动提醒
		writeFileSync(handoff, "charlie\n", "utf8");
		const results = await h2.emit("before_agent_start", { type: "before_agent_start", prompt: "继续" }, ctx);
		const injected = results.find(
			(item): item is { message: { content: string } } =>
				Boolean(item && typeof item === "object" && "message" in item),
		);
		assert.ok(injected, "第二轮外部改动后应注入提醒");
		assert.match(injected.message.content, /handoff\.txt/);

		// 重读后归零
		await h2.emit("tool_result", readEvent("handoff.txt"), ctx);
		assert.equal(statuses.get(STATUS_KEY), "写入 0 文件 +0 −0 · 已读变化 0");

		// 再点一次 /refresh：无目标
		await refresh({}, ctx);
		assert.equal(h2.sentUserMessages.length, 1);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
