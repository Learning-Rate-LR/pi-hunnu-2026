import { visibleWidth } from "@earendil-works/pi-tui";
import type { ChangeRecord, DriftItem } from "./types.ts";

const PATH_COLUMN_WIDTH = 34;
const LABEL_COLUMN_WIDTH = 16;

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function fit(value: string, budget: number): string {
	let result = "";
	for (const { segment } of segmenter.segment(value)) {
		budget -= visibleWidth(segment);
		if (budget < 0) break;
		result += segment;
	}
	return result;
}

/** 长路径中间截断，保留文件名与末尾两级目录 */
export function truncatePath(path: string, max = 60): string {
	if (max <= 0) return "";
	if (visibleWidth(path) <= max) return path;
	const segments = path.split("/");
	for (let count = Math.min(3, segments.length); count >= 1; count--) {
		const tail = segments.slice(-count).join("/");
		const budget = max - visibleWidth(tail);
		if (budget < 2) continue;
		const head = fit(segments.slice(0, -count).join("/"), budget - 3);
		return head ? `${head}/…/${tail}` : `…/${tail}`;
	}
	const filename = segments.at(-1) ?? "";
	const segmentsFromEnd = Array.from(segmenter.segment(filename), ({ segment }) => segment).reverse();
	let suffix = "";
	let budget = max - 1;
	for (const segment of segmentsFromEnd) {
		budget -= visibleWidth(segment);
		if (budget < 0) break;
		suffix = segment + suffix;
	}
	return `…${suffix}`;
}

function pad(value: string, columns: number): string {
	return value + " ".repeat(Math.max(0, columns - visibleWidth(value)));
}

function renderPathColumn(path: string): string {
	return pad(truncatePath(path, PATH_COLUMN_WIDTH - 2), PATH_COLUMN_WIDTH);
}

function comparePaths(a: { path: string }, b: { path: string }): number {
	return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
}

function formatClock(timestamp: number): string {
	const date = new Date(timestamp);
	const hh = `${date.getHours()}`.padStart(2, "0");
	const mm = `${date.getMinutes()}`.padStart(2, "0");
	return `${hh}:${mm}`;
}

/** 状态行：写入 N 文件 +X −Y · 已读变化 M */
export function renderStatus(summary: { files: number; added: number; removed: number; staleReads: number }): string {
	return `写入 ${summary.files} 文件 +${summary.added} −${summary.removed} · 已读变化 ${summary.staleReads}`;
}

function renderDriftSection(drift: readonly DriftItem[], totalReads: number): string[] {
	const changed = drift.filter((item) => item.kind !== "read-unchanged").sort(comparePaths);
	const lines = [`已读变化（${changed.length} 个文件，共读过 ${totalReads} 个）`];
	for (const item of changed) {
		const deleted = item.kind === "read-deleted";
		const label = deleted ? "已读文件已删除" : "已读变化";
		const detail = `读取于 ${formatClock(item.readAt)}${deleted ? "" : "，磁盘已修改"}`;
		lines.push(`  ${renderPathColumn(item.path)}${pad(label, LABEL_COLUMN_WIDTH)}${detail}`);
	}
	return lines;
}

function renderWriteSection(records: readonly ChangeRecord[]): string[] {
	const rows = [...records].sort(comparePaths).map((record) => ({
		record,
		calls: `${record.calls} 次`,
		delta: `+${record.added} −${record.removed}`,
	}));
	const callsWidth = rows.reduce((max, row) => Math.max(max, visibleWidth(row.calls) + 2), 8);
	const deltaWidth = rows.reduce((max, row) => Math.max(max, visibleWidth(row.delta) + 2), 0);
	const calls = records.reduce((sum, item) => sum + item.calls, 0);
	const failures = records.reduce((sum, item) => sum + item.failures, 0);
	const lines = [
		`本会话写入（${records.length} 个文件，write/edit 共 ${calls} 次调用，失败 ${failures} 次）`,
	];
	for (const { record, calls, delta } of rows) {
		const suffix = record.failures > 0 ? `${pad(delta, deltaWidth)}失败 ${record.failures} 次` : delta;
		lines.push(
			`  ${renderPathColumn(record.path)}${pad(record.tool, 7)}${pad(calls, callsWidth)}${suffix}`,
		);
	}
	return lines;
}

/** /sync 面板：两个分区 */
export function renderPanel(options: {
	drift: readonly DriftItem[];
	reads: number;
	records: readonly ChangeRecord[];
	baseline: string;
}): string[] {
	if (options.reads === 0 && options.drift.length === 0 && options.records.length === 0) {
		return ["会话一致性：本会话没有读取或写入文件。"];
	}
	return [
		`会话一致性（基线 ${options.baseline}）`,
		"",
		...renderDriftSection(options.drift, options.reads),
		"",
		...renderWriteSection(options.records),
	];
}

/** 回滚结果 */
export function renderUndoResult(path: string, added: number, removed: number, remaining: number): string {
	return `已回滚 ${path}（+${added} −${removed}），本会话剩余可回滚 ${remaining} 步。`;
}

/** 回滚冲突提示 */
export function renderConflictPrompt(path: string): string {
	return `${path} 在本次写入后被外部修改（当前 hash 与快照不一致）。确认要覆盖回滚吗？`;
}

/** 无可回滚内容 */
export function renderNoUndo(): string {
	return "本会话没有可回滚的写入记录。";
}

/** 重读结果 */
export function renderRefreshResult(paths: readonly string[]): string {
	return `已让模型重新读取 ${paths.length} 个变化文件：${paths.join("、")}。`;
}
