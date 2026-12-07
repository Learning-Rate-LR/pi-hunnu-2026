import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fingerprintFile } from "../detect.ts";
import { PANEL_KEY, STATUS_KEY } from "../types.ts";
import {
	createCtx,
	createHarness,
	editEvents,
	readEntry,
	readEvent,
	writeEvents,
} from "./harness.ts";
import {
	emptySessionFlow,
	normalFlow,
	resumeFlow,
	rollbackConflictFlow,
} from "./fixtures/integration-cases.ts";

function tempDir(): string {
	return mkdtempSync(join(tmpdir(), "consistency-integration-"));
}

test("集成：正常读取与写入后，状态和面板同步更新", async () => {
	const dir = tempDir();
	try {
		const file = join(dir, normalFlow.path);
		writeFileSync(file, normalFlow.before, "utf8");
		const harness = createHarness();
		const { ctx, statuses, widgets } = createCtx(dir, [], { value: false });

		await harness.emit("tool_result", readEvent(normalFlow.path), ctx);
		assert.equal(statuses.get(STATUS_KEY), "写入 0 文件 +0 −0 · 已读变化 0");

		const events = editEvents(normalFlow.path, normalFlow.before, normalFlow.after);
		await harness.emit("tool_call", events.call, ctx);
		writeFileSync(file, normalFlow.after, "utf8");
		await harness.emit("tool_result", events.result, ctx);

		assert.equal(statuses.get(STATUS_KEY), "写入 1 文件 +1 −1 · 已读变化 0");
		const sync = harness.commands.get("sync");
		assert.ok(sync);
		await sync({}, ctx);
		assert.match(String(widgets.get(PANEL_KEY)), /profile\.txt/);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("集成：恢复会话发现旧内容，/refresh 追加用户消息并在重读后清空变化", async () => {
	const dir = tempDir();
	try {
		const file = join(dir, resumeFlow.path);
		writeFileSync(file, resumeFlow.before, "utf8");
		const previous = fingerprintFile(file);
		assert.ok(previous);
		writeFileSync(file, resumeFlow.after, "utf8");

		const harness = createHarness();
		const { ctx, statuses, notes } = createCtx(
			dir,
			[readEntry(resumeFlow.path, previous.hash, previous.size, 10)],
			{ value: false },
		);
		await harness.emit("session_start", { type: "session_start", reason: "startup" }, ctx);
		assert.equal(statuses.get(STATUS_KEY), "写入 0 文件 +0 −0 · 已读变化 1");

		const refresh = harness.commands.get("refresh");
		assert.ok(refresh);
		await refresh({}, ctx);
		assert.equal(harness.sentUserMessages.length, 1);
		assert.match(String(harness.sentUserMessages[0]?.content), /handoff\.txt（已修改）/);
		assert.ok(notes.some((note) => note.includes("已让模型重新读取 1 个变化文件")));

		await harness.emit("tool_result", readEvent(resumeFlow.path, "reread-1"), ctx);
		assert.equal(statuses.get(STATUS_KEY), "写入 0 文件 +0 −0 · 已读变化 0");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("集成：回滚冲突拒绝后不改文件，确认后恢复写入前内容", async () => {
	const dir = tempDir();
	try {
		const file = join(dir, rollbackConflictFlow.path);
		writeFileSync(file, rollbackConflictFlow.before, "utf8");
		const answer = { value: false };
		const harness = createHarness();
		const { ctx, notes } = createCtx(dir, [], answer);
		const events = editEvents(
			rollbackConflictFlow.path,
			rollbackConflictFlow.before,
			rollbackConflictFlow.after,
		);

		await harness.emit("tool_call", events.call, ctx);
		writeFileSync(file, rollbackConflictFlow.after, "utf8");
		await harness.emit("tool_result", events.result, ctx);
		writeFileSync(file, rollbackConflictFlow.external, "utf8");

		const undo = harness.commands.get("undo");
		assert.ok(undo);
		await undo({}, ctx);
		assert.equal(readFileSync(file, "utf8"), rollbackConflictFlow.external);
		assert.ok(notes.some((note) => note.includes("已取消回滚")));

		answer.value = true;
		await undo({}, ctx);
		assert.equal(readFileSync(file, "utf8"), rollbackConflictFlow.before);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("集成：A2 两次 edit 与一次 write 可按三次 /undo 逐步回滚", async () => {
	const dir = tempDir();
	try {
		const demo = join(dir, "demo.txt");
		const note = join(dir, "note.md");
		writeFileSync(demo, "alpha\n", "utf8");
		const harness = createHarness();
		const { ctx, statuses, notes } = createCtx(dir, [], { value: true });

		const firstEdit = editEvents("demo.txt", "alpha\n", "beta\n", "edit-1");
		await harness.emit("tool_call", firstEdit.call, ctx);
		writeFileSync(demo, "beta\n", "utf8");
		await harness.emit("tool_result", firstEdit.result, ctx);

		const secondEdit = editEvents("demo.txt", "beta\n", "gamma\n", "edit-2");
		await harness.emit("tool_call", secondEdit.call, ctx);
		writeFileSync(demo, "gamma\n", "utf8");
		await harness.emit("tool_result", secondEdit.result, ctx);

		const noteWrite = writeEvents("note.md", "note\n");
		await harness.emit("tool_call", noteWrite.call, ctx);
		writeFileSync(note, "note\n", "utf8");
		await harness.emit("tool_result", noteWrite.result, ctx);
		assert.equal(statuses.get(STATUS_KEY), "写入 2 文件 +3 −2 · 已读变化 0");

		const undo = harness.commands.get("undo");
		assert.ok(undo);
		await undo({}, ctx);
		assert.equal(readFileSync(demo, "utf8"), "gamma\n");
		assert.equal(existsSync(note), false);

		await undo({}, ctx);
		assert.equal(readFileSync(demo, "utf8"), "beta\n");
		await undo({}, ctx);
		assert.equal(readFileSync(demo, "utf8"), "alpha\n");
		assert.equal(statuses.get(STATUS_KEY), "写入 0 文件 +0 −0 · 已读变化 0");

		await undo({}, ctx);
		assert.ok(notes.at(-1)?.includes("没有可回滚的写入记录"));
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("集成：A3 已读文件删除与同一文件三次 edit 的边界分类", async () => {
	const deletedDir = tempDir();
	const editedDir = tempDir();
	try {
		const deletedFile = join(deletedDir, "deleted.txt");
		writeFileSync(deletedFile, "temporary\n", "utf8");
		const previous = fingerprintFile(deletedFile);
		assert.ok(previous);
		unlinkSync(deletedFile);

		const deletedHarness = createHarness();
		const deletedCtx = createCtx(
			deletedDir,
			[readEntry("deleted.txt", previous.hash, previous.size, 20)],
			{ value: false },
		);
		await deletedHarness.emit(
			"session_start",
			{ type: "session_start", reason: "startup" },
			deletedCtx.ctx,
		);
		assert.equal(deletedCtx.statuses.get(STATUS_KEY), "写入 0 文件 +0 −0 · 已读变化 1");
		assert.match(String(deletedCtx.widgets.get(PANEL_KEY)), /已读文件已删除/);

		const editedFile = join(editedDir, "demo.txt");
		writeFileSync(editedFile, "one\n", "utf8");
		const editedHarness = createHarness();
		const editedCtx = createCtx(editedDir, [], { value: false });
		for (const [index, [before, after]] of [["one\n", "two\n"], ["two\n", "three\n"], ["three\n", "four\n"]].entries()) {
			const events = editEvents("demo.txt", before, after, `edit-${index + 1}`);
			await editedHarness.emit("tool_call", events.call, editedCtx.ctx);
			writeFileSync(editedFile, after, "utf8");
			await editedHarness.emit("tool_result", events.result, editedCtx.ctx);
		}
		const sync = editedHarness.commands.get("sync");
		assert.ok(sync);
		await sync({}, editedCtx.ctx);
		const panel = String(editedCtx.widgets.get(PANEL_KEY));
		assert.match(panel, /demo\.txt/);
		assert.match(panel, /3 次/);
	} finally {
		rmSync(deletedDir, { recursive: true, force: true });
		rmSync(editedDir, { recursive: true, force: true });
	}
});

test("集成：空会话不产生刷新消息，面板显示空状态", async () => {
	const dir = tempDir();
	try {
		const harness = createHarness();
		const { ctx, statuses, widgets, notes } = createCtx(dir, [], { value: false });
		await harness.emit("session_start", { type: "session_start", reason: "new" }, ctx);
		assert.equal(statuses.get(STATUS_KEY), "写入 0 文件 +0 −0 · 已读变化 0");

		const refresh = harness.commands.get("refresh");
		assert.ok(refresh);
		await refresh({}, ctx);
		assert.equal(harness.sentUserMessages.length, 0);
		assert.ok(notes.some((note) => note.includes("没有需要重新读取的变化文件")));

		const sync = harness.commands.get("sync");
		assert.ok(sync);
		await sync({}, ctx);
		assert.match(String(widgets.get(PANEL_KEY)), new RegExp(emptySessionFlow.expectedPanel));
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("集成：非 TUI 模式执行 /refresh 时返回不支持提示", async () => {
	const dir = tempDir();
	try {
		const harness = createHarness();
		const { ctx, notes } = createCtx(dir, [], { value: false }, { mode: "print" });
		const refresh = harness.commands.get("refresh");
		assert.ok(refresh);
		const errors: string[] = [];
		const originalError = console.error;
		console.error = (...args: unknown[]) => {
			errors.push(args.map(String).join(" "));
		};
		try {
			await refresh({}, ctx);
		} finally {
			console.error = originalError;
		}
		assert.equal(harness.sentUserMessages.length, 0);
		assert.ok(notes.some((note) => note.includes("当前模式不支持 /refresh")));
		assert.ok(errors.some((message) => message.includes("当前模式不支持 /refresh")));
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
