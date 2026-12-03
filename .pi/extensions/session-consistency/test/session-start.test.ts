import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { fingerprintFile } from "../detect.ts";
import registerConsistency from "../index.ts";
import { PANEL_KEY, READ_ENTRY_TYPE, STATUS_KEY } from "../types.ts";

type Handler = (event: unknown, ctx: unknown) => unknown;

/** 用假的 pi 与 ctx 驱动扩展：不启动 TUI，只验证事件接线 */
function createHarness() {
	const handlers = new Map<string, Handler[]>();
	const commands = new Map<string, Handler>();
	const appended: Array<{ customType: string; data: unknown }> = [];
	const pi = {
		on(name: string, handler: Handler) {
			const list = handlers.get(name) ?? [];
			list.push(handler);
			handlers.set(name, list);
			return () => {};
		},
		appendEntry(customType: string, data: unknown) {
			appended.push({ customType, data });
		},
		registerCommand(name: string, definition: { handler: Handler }) {
			commands.set(name, definition.handler);
		},
		registerShortcut(_key: unknown, definition: { handler: Handler }) {
			commands.set("ctrl+u", definition.handler);
		},
	};
	registerConsistency(pi as unknown as ExtensionAPI);

	async function emit(name: string, event: unknown, ctx: unknown): Promise<void> {
		for (const handler of handlers.get(name) ?? []) await handler(event, ctx);
	}

	return { emit, commands, appended };
}

function createCtx(cwd: string, sessionEntries: unknown[], answer: { value: boolean }) {
	const statuses = new Map<string, string>();
	const widgets = new Map<string, unknown>();
	const notes: string[] = [];
	const ctx = {
		cwd,
		hasUI: true,
		sessionManager: { getEntries: () => sessionEntries },
		ui: {
			setStatus: (key: string, value: string) => {
				statuses.set(key, value);
			},
			setWidget: (key: string, value: unknown) => {
				widgets.set(key, value);
			},
			notify: (message: string) => {
				notes.push(message);
			},
			confirm: async () => answer.value,
		},
	};
	return {
		ctx: ctx as unknown as ExtensionContext,
		statuses,
		widgets,
		notes,
	};
}

function readEntry(path: string, hash: string, size: number, at: number) {
	return { type: "custom", customType: READ_ENTRY_TYPE, data: { path, hash, size, at, toolCallId: "call-" + at } };
}

test("session_start：-c 恢复（reason 为 startup）时自动检测已读变化", async () => {
	const dir = mkdtempSync(join(tmpdir(), "consistency-start-"));
	try {
		const file = join(dir, "profile.txt");
		writeFileSync(file, "alpha\n", "utf8");
		const before = fingerprintFile(file);
		assert.ok(before);
		// 上次会话读过 alpha，之后磁盘被改成 bravo
		writeFileSync(file, "bravo\n", "utf8");

		const harness = createHarness();
		const { ctx, statuses, widgets, notes } = createCtx(dir, [readEntry("profile.txt", before.hash, before.size, 1)], {
			value: false,
		});
		// coding-agent 在 -c 恢复时传的是 startup，不是 resume
		await harness.emit("session_start", { type: "session_start", reason: "startup" }, ctx);

		assert.equal(statuses.get(STATUS_KEY), "写入 0 文件 +0 −0 · 已读变化 1");
		assert.ok(widgets.has(PANEL_KEY), "变化时应自动显示面板");
		assert.ok(
			notes.some((note) => note.includes("在磁盘上发生变化")),
			"变化时应给出提示",
		);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("session_start：全新会话没有读指纹时不做检测、不提示", async () => {
	const dir = mkdtempSync(join(tmpdir(), "consistency-start-"));
	try {
		const harness = createHarness();
		const { ctx, statuses, widgets, notes } = createCtx(dir, [], { value: false });
		await harness.emit("session_start", { type: "session_start", reason: "startup" }, ctx);

		assert.equal(statuses.get(STATUS_KEY), "写入 0 文件 +0 −0 · 已读变化 0");
		assert.equal(widgets.has(PANEL_KEY), false);
		assert.equal(notes.length, 0);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("undo：外部改动后拒绝回滚，快照不重复入栈，下一次回滚仍只剩一步", async () => {
	const dir = mkdtempSync(join(tmpdir(), "consistency-undo-"));
	try {
		const file = join(dir, "f.txt");
		writeFileSync(file, "a\n", "utf8");

		const harness = createHarness();
		const answer = { value: false };
		const { ctx, notes } = createCtx(dir, [], answer);

		await harness.emit("tool_call", { type: "tool_call", toolName: "edit", toolCallId: "t1", input: { path: "f.txt" } }, ctx);
		writeFileSync(file, "b\n", "utf8");
		await harness.emit(
			"tool_result",
			{
				type: "tool_result",
				toolName: "edit",
				toolCallId: "t1",
				input: { path: "f.txt", edits: [{ oldText: "a\n", newText: "b\n" }] },
				isError: false,
			},
			ctx,
		);

		// 会话外把文件改成 c\n，形成冲突
		writeFileSync(file, "c\n", "utf8");

		const undo = harness.commands.get("undo");
		assert.ok(undo);

		// 第一次：确认框选"不覆盖"
		await undo({}, ctx);
		assert.equal(readFileSync(file, "utf8"), "c\n");
		assert.ok(notes.some((note) => note.includes("已取消回滚")), "拒绝后应提示已取消");

		// 第二次：确认覆盖，应当回滚到 a\n，且可回滚步数归零
		answer.value = true;
		await undo({}, ctx);
		assert.equal(readFileSync(file, "utf8"), "a\n");
		const last = notes[notes.length - 1];
		assert.match(last, /已回滚 f\.txt（\+1 −1）/);
		assert.match(last, /剩余可回滚 0 步/);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
