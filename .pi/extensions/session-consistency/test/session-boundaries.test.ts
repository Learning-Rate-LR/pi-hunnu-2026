import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fingerprintFile } from "../detect.ts";
import { createCtx, createHarness, editEvents, readEntry, readEvent } from "./harness.ts";
import { STATUS_KEY } from "../types.ts";

test("session_start reload：保留本会话的写入记录与快照", async () => {
	const dir = mkdtempSync(join(tmpdir(), "consistency-reload-"));
	try {
		const file = join(dir, "f.txt");
		writeFileSync(file, "a\n", "utf8");

		const harness = createHarness();
		const { ctx, statuses } = createCtx(dir, [], { value: true });
		const events = editEvents("f.txt", "a\n", "b\n");
		await harness.emit("tool_call", events.call, ctx);
		writeFileSync(file, "b\n", "utf8");
		await harness.emit("tool_result", events.result, ctx);
		assert.match(statuses.get(STATUS_KEY) ?? "", /写入 1 文件/);

		// /reload：同进程重载，写入记录不能丢
		await harness.emit("session_start", { type: "session_start", reason: "reload" }, ctx);
		assert.match(statuses.get(STATUS_KEY) ?? "", /写入 1 文件 \+1 −1/);

		// 之后仍然可以回滚，说明快照还在
		const undo = harness.commands.get("undo");
		assert.ok(undo);
		await undo({}, ctx);
		assert.equal(readFileSync(file, "utf8"), "a\n");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("session_start reload：重新比对磁盘，磁盘改了要报已读变化", async () => {
	const dir = mkdtempSync(join(tmpdir(), "consistency-reload-"));
	try {
		const file = join(dir, "notes.md");
		writeFileSync(file, "one\n", "utf8");
		const before = fingerprintFile(file);
		assert.ok(before);
		writeFileSync(file, "two\n", "utf8");

		const harness = createHarness();
		const { ctx, statuses } = createCtx(dir, [readEntry("notes.md", before.hash, before.size, 1)], { value: true });
		await harness.emit("session_start", { type: "session_start", reason: "startup" }, ctx);
		assert.match(statuses.get(STATUS_KEY) ?? "", /已读变化 1/);

		writeFileSync(file, "three\n", "utf8");
		await harness.emit("session_start", { type: "session_start", reason: "reload" }, ctx);
		assert.match(statuses.get(STATUS_KEY) ?? "", /已读变化 1/);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("session_start new：清空读指纹、写入记录与快照", async () => {
	const dir = mkdtempSync(join(tmpdir(), "consistency-new-"));
	try {
		const file = join(dir, "f.txt");
		writeFileSync(file, "a\n", "utf8");

		const harness = createHarness();
		const { ctx, statuses, notes } = createCtx(dir, [], { value: true });
		const events = editEvents("f.txt", "a\n", "b\n");
		await harness.emit("tool_call", events.call, ctx);
		writeFileSync(file, "b\n", "utf8");
		await harness.emit("tool_result", events.result, ctx);
		assert.match(statuses.get(STATUS_KEY) ?? "", /写入 1 文件/);

		await harness.emit("session_start", { type: "session_start", reason: "new" }, ctx);
		assert.equal(statuses.get(STATUS_KEY), "写入 0 文件 +0 −0 · 已读变化 0");

		// 新建会话后没有可回滚内容
		const undo = harness.commands.get("undo");
		assert.ok(undo);
		await undo({}, ctx);
		assert.equal(notes[notes.length - 1], "本会话没有可回滚的写入记录。");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("session_start resume / fork：从会话条目恢复读指纹并立即检测，写入记录为空", async () => {
	const dir = mkdtempSync(join(tmpdir(), "consistency-resume-"));
	try {
		const file = join(dir, "handoff.txt");
		writeFileSync(file, "--profile alpha\n", "utf8");
		const before = fingerprintFile(file);
		assert.ok(before);
		writeFileSync(file, "--profile bravo\n", "utf8");

		for (const reason of ["resume", "fork"]) {
			const harness = createHarness();
			const { ctx, statuses } = createCtx(dir, [readEntry("handoff.txt", before.hash, before.size, 1)], { value: true });
			await harness.emit("session_start", { type: "session_start", reason }, ctx);
			assert.match(statuses.get(STATUS_KEY) ?? "", /已读变化 1/, reason + " 应恢复读指纹并检测");
			assert.match(statuses.get(STATUS_KEY) ?? "", /写入 0 文件/, reason + " 不应带入写入记录");
		}
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("read：重新读取变化文件后，状态行的已读变化立刻归零", async () => {
	const dir = mkdtempSync(join(tmpdir(), "consistency-reread-"));
	try {
		const file = join(dir, "scratch.txt");
		writeFileSync(file, "old\n", "utf8");
		const before = fingerprintFile(file);
		assert.ok(before);
		writeFileSync(file, "new\n", "utf8");

		const harness = createHarness();
		const { ctx, statuses } = createCtx(dir, [readEntry("scratch.txt", before.hash, before.size, 1)], { value: true });
		await harness.emit("session_start", { type: "session_start", reason: "startup" }, ctx);
		assert.match(statuses.get(STATUS_KEY) ?? "", /已读变化 1/);

		// 重新读取最新内容后，旧结论作废
		await harness.emit("tool_result", readEvent("scratch.txt"), ctx);
		assert.equal(statuses.get(STATUS_KEY), "写入 0 文件 +0 −0 · 已读变化 0");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
