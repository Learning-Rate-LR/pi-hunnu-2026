import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import registerConsistency from "../index.ts";
import { READ_ENTRY_TYPE } from "../types.ts";

type Handler = (event: unknown, ctx: unknown) => unknown;

/** 用假的 pi 驱动扩展，不启动 TUI；只验证事件接线与状态输出 */
export function createHarness() {
	const handlers = new Map<string, Handler[]>();
	const commands = new Map<string, Handler>();
	const appended: Array<{ customType: string; data: unknown }> = [];
	const sentUserMessages: Array<{ content: unknown; options: unknown }> = [];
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
		sendUserMessage(content: unknown, options?: unknown) {
			sentUserMessages.push({ content, options });
		},
		registerCommand(name: string, definition: { handler: Handler }) {
			commands.set(name, definition.handler);
		},
		registerShortcut(key: unknown, definition: { handler: Handler }) {
			commands.set(String(key), definition.handler);
		},
	};
	registerConsistency(pi as unknown as ExtensionAPI);

	async function emit(name: string, event: unknown, ctx: unknown): Promise<unknown[]> {
		const results: unknown[] = [];
		for (const handler of handlers.get(name) ?? []) results.push(await handler(event, ctx));
		return results;
	}

	return { emit, commands, appended, sentUserMessages };
}

export function createCtx(
	cwd: string,
	sessionEntries: unknown[],
	answer: { value: boolean },
	options: { mode?: "tui" | "rpc" | "json" | "print"; idle?: boolean } = {},
) {
	const statuses = new Map<string, string>();
	const widgets = new Map<string, unknown>();
	const notes: string[] = [];
	const ctx = {
		cwd,
		mode: options.mode ?? "tui",
		hasUI: true,
		isIdle: () => options.idle ?? true,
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

/** 构造一条"上次会话读过某文件"的会话条目 */
export function readEntry(path: string, hash: string, size: number, at: number) {
	return { type: "custom", customType: READ_ENTRY_TYPE, data: { path, hash, size, at, toolCallId: "call-" + at } };
}

/** 构造一次 read 的 tool_result 事件 */
export function readEvent(path: string, toolCallId = "read-1") {
	return { type: "tool_result", toolName: "read", toolCallId, input: { path }, isError: false, result: "" };
}

/** 构造一次 edit 的 tool_call + tool_result 事件对 */
export function editEvents(path: string, oldText: string, newText: string, toolCallId = "edit-1") {
	return {
		call: { type: "tool_call", toolName: "edit", toolCallId, input: { path } },
		result: {
			type: "tool_result",
			toolName: "edit",
			toolCallId,
			input: { path, edits: [{ oldText, newText }] },
			isError: false,
			result: "",
		},
	};
}

/** 构造一次 write 的 tool_call + tool_result 事件对 */
export function writeEvents(path: string, content: string, toolCallId = "write-1") {
	return {
		call: { type: "tool_call", toolName: "write", toolCallId, input: { path, content } },
		result: {
			type: "tool_result",
			toolName: "write",
			toolCallId,
			input: { path, content },
			isError: false,
			result: "",
		},
	};
}
