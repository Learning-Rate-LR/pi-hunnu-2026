import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fingerprintFile } from "../detect.ts";
import { createCtx, createHarness, readEntry } from "./harness.ts";
import { PANEL_KEY, STATUS_KEY } from "../types.ts";

/** 造一个"上次读过、现在磁盘已变"的场景 */
function changedWorkspace() {
	const dir = mkdtempSync(join(tmpdir(), "consistency-ux-"));
	const file = join(dir, "profile.txt");
	writeFileSync(file, "alpha\n", "utf8");
	const before = fingerprintFile(file);
	assert.ok(before);
	writeFileSync(file, "bravo\n", "utf8");
	return { dir, entries: [readEntry("profile.txt", before.hash, before.size, 1)] };
}

test("恢复会话：确认框选是，自动让模型重读", async () => {
	const { dir, entries } = changedWorkspace();
	try {
		const harness = createHarness();
		const { ctx, notes } = createCtx(dir, entries, { value: true });
		await harness.emit("session_start", { type: "session_start", reason: "startup" }, ctx);

		assert.equal(harness.sentUserMessages.length, 1);
		assert.match(String(harness.sentUserMessages[0].content), /profile\.txt/);
		assert.ok(notes.some((note) => note.includes("已让模型重新读取 1 个变化文件")));
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("恢复会话：确认框选否，只提示、不发送重读请求", async () => {
	const { dir, entries } = changedWorkspace();
	try {
		const harness = createHarness();
		const { ctx, notes, widgets, statuses } = createCtx(dir, entries, { value: false });
		await harness.emit("session_start", { type: "session_start", reason: "startup" }, ctx);

		assert.equal(harness.sentUserMessages.length, 0);
		assert.ok(notes.some((note) => note.includes("在磁盘上发生变化")));
		assert.ok(widgets.has(PANEL_KEY), "有变化时面板照常弹出");
		assert.equal(statuses.get(STATUS_KEY), "写入 0 文件 +0 −0 · 已读变化 1");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("before_agent_start：有已读变化时注入重读提醒", async () => {
	const { dir, entries } = changedWorkspace();
	try {
		const harness = createHarness();
		const { ctx } = createCtx(dir, entries, { value: false });
		await harness.emit("session_start", { type: "session_start", reason: "startup" }, ctx);

		const results = await harness.emit(
			"before_agent_start",
			{ type: "before_agent_start", prompt: "继续上次的活" },
			ctx,
		);
		const injected = results.find(
			(item): item is { message: { customType: string; content: string; display: boolean } } =>
				Boolean(item && typeof item === "object" && "message" in item),
		);
		assert.ok(injected, "应当返回一条注入消息");
		assert.equal(injected.message.customType, "consistency/drift");
		assert.match(injected.message.content, /profile\.txt/);
		assert.match(injected.message.content, /请使用 read 工具重新读取/);
		assert.equal(injected.message.display, true);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("before_agent_start：没有变化时不注入任何消息", async () => {
	const dir = mkdtempSync(join(tmpdir(), "consistency-ux-"));
	try {
		const harness = createHarness();
		const { ctx } = createCtx(dir, [], { value: false });
		await harness.emit("session_start", { type: "session_start", reason: "startup" }, ctx);

		const results = await harness.emit(
			"before_agent_start",
			{ type: "before_agent_start", prompt: "你好" },
			ctx,
		);
		assert.equal(
			results.some((item) => Boolean(item)),
			false,
			"没有变化时不应注入消息",
		);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("/refresh 已发送重读请求后，before_agent_start 不再重复注入", async () => {
	const { dir, entries } = changedWorkspace();
	try {
		const harness = createHarness();
		const { ctx } = createCtx(dir, entries, { value: false });
		await harness.emit("session_start", { type: "session_start", reason: "startup" }, ctx);

		const refresh = harness.commands.get("refresh");
		assert.ok(refresh, "/refresh 命令应已注册");
		await refresh({}, ctx);
		assert.equal(harness.sentUserMessages.length, 1);

		const results = await harness.emit(
			"before_agent_start",
			{ type: "before_agent_start", prompt: "继续" },
			ctx,
		);
		assert.equal(
			results.some((item) => Boolean(item)),
			false,
			"刚发过重读请求的下一轮不应再注入提醒",
		);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("F5 快捷键与 /refresh 行为一致", async () => {
	const { dir, entries } = changedWorkspace();
	try {
		const harness = createHarness();
		const { ctx, notes } = createCtx(dir, entries, { value: false });
		await harness.emit("session_start", { type: "session_start", reason: "startup" }, ctx);

		const f5 = harness.commands.get("f5");
		assert.ok(f5, "F5 快捷键应已注册");
		await f5(ctx);
		assert.equal(harness.sentUserMessages.length, 1);
		assert.ok(notes.some((note) => note.includes("已让模型重新读取")));
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
