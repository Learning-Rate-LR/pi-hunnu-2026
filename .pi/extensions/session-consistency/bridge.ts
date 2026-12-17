import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { aggregateWrites, summarize, type Ledger } from "./ledger.ts";
import type { ExternalContextState } from "./context-commands.ts";
import type { ChangeRecord, DriftItem, DriftKind } from "./types.ts";

/**
 * 扩展与外部面板之间的桥：扩展把当前状态写成 JSON 文件，外部面板轮询读取；
 * 面板点按钮时写命令文件，扩展轮询读取并执行。
 *
 * 只读写两个临时文件，不监听端口、不建服务器。
 */
export const STATE_PATH = join(tmpdir(), "pi-session-consistency-state.json");
export const COMMAND_PATH = join(tmpdir(), "pi-session-consistency-cmd.json");

export interface ExternalState {
	updatedAt: number;
	status: string;
	reads: number;
	staleReads: number;
	undoable: number;
	drift: Array<{ path: string; kind: DriftKind; readAt: number }>;
	writes: ChangeRecord[];
	lastMessage: string;
	context?: ExternalContextState;
}

export interface ExternalCommand {
	seq: number;
	command: string;
	payload?: Record<string, unknown>;
}

export function buildExternalState(ledger: Ledger, lastMessage: string, context?: ExternalContextState): ExternalState {
	const summary = summarize(ledger);
	const state: ExternalState = {
		updatedAt: Date.now(),
		status: `写入 ${summary.files} 文件 +${summary.added} −${summary.removed} · 已读变化 ${summary.staleReads}`,
		reads: ledger.reads.size,
		staleReads: summary.staleReads,
		undoable: summary.undoable,
		drift: ledger.drift
			.filter((item) => item.kind !== "read-unchanged")
			.map((item) => ({ path: item.path, kind: item.kind, readAt: item.readAt })),
		writes: aggregateWrites(ledger),
		lastMessage,
	};
	if (context) state.context = context;
	return state;
}

export function writeExternalState(state: ExternalState, path: string = STATE_PATH): void {
	try {
		writeFileSync(path, JSON.stringify(state), "utf8");
	} catch {
		// 外部面板写不出去不影响扩展本身
	}
}

/** 读取比 lastSeq 更新的命令；没写文件、没变化或解析失败都返回 undefined */
export function readNewCommand(lastSeq: number, path: string = COMMAND_PATH): ExternalCommand | undefined {
	try {
		const raw = readFileSync(path, "utf8");
		const parsed = JSON.parse(raw) as Partial<ExternalCommand>;
		if (typeof parsed.seq !== "number" || typeof parsed.command !== "string") return undefined;
		if (parsed.seq <= lastSeq) return undefined;
		const payload =
			parsed.payload && typeof parsed.payload === "object" && !Array.isArray(parsed.payload)
				? (parsed.payload as Record<string, unknown>)
				: undefined;
		return payload
			? { seq: parsed.seq, command: parsed.command, payload }
			: { seq: parsed.seq, command: parsed.command };
	} catch {
		return undefined;
	}
}

/** 面板点按钮时调用：写入一条带时间戳的命令（可带参数） */
export function sendExternalCommand(
	command: string,
	path: string = COMMAND_PATH,
	payload?: Record<string, unknown>,
): void {
	try {
		const record: ExternalCommand = { seq: Date.now(), command };
		if (payload) record.payload = payload;
		writeFileSync(path, JSON.stringify(record), "utf8");
	} catch {
		// 同上，写不出去只是面板点了没反应
	}
}

/** 面板展示用：把 drift 翻译成一句人话 */
export function describeDrift(item: { path: string; kind: DriftKind }): string {
	if (item.kind === "read-deleted") return `${item.path}（已删除）`;
	return `${item.path}（已修改）`;
}

/** 面板展示用：把一条写入记录翻译成一行 */
export function describeWrite(record: ChangeRecord): string {
	const suffix = record.failures > 0 ? ` 失败 ${record.failures} 次` : "";
	return `${record.path}  ${record.tool} ${record.calls} 次  +${record.added} −${record.removed}${suffix}`;
}

export function countUiState(state: ExternalState): { changed: number; writes: number } {
	return { changed: state.drift.length, writes: state.writes.length };
}

/** 供外部面板脚本/文档引用：是否启用桥接（只有显式设置才启用，测试默认关闭） */
export function bridgeEnabled(): boolean {
	return process.env.PI_CONSISTENCY_BRIDGE === "1";
}

export type { DriftItem };
