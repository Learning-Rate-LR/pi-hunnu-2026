import type { ChangeRecord, DriftItem } from "./types.ts";

/**
 * 呈现模块占位实现（T3 负责替换与补测试）。
 *
 * 输出格式按需求文档 4.4 节；T3 的交付是补齐截断宽度、数值列对齐、
 * 多文件排序与三组示例输出。
 */

/** 长路径中间截断，保留文件名与末尾两级目录 */
export function truncatePath(path: string, max = 60): string {
	if (path.length <= max) return path;
	const segments = path.split("/");
	const tail = segments.slice(-3).join("/");
	if (tail.length + 4 >= max) return `…/${tail.slice(-(max - 2))}`;
	const head = segments.slice(0, Math.max(1, segments.length - 3)).join("/");
	const headKeep = Math.max(4, max - tail.length - 4);
	return `${head.slice(0, headKeep)}/…/${tail}`;
}

function pad(value: string, width: number): string {
	const visual = [...value].reduce((sum, char) => sum + (char.charCodeAt(0) > 0x2e80 ? 2 : 1), 0);
	return value + " ".repeat(Math.max(0, width - visual));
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
	const changed = drift.filter((item) => item.kind !== "read-unchanged");
	if (changed.length === 0) return ["已读变化（0 个文件）"];
	const lines = [`已读变化（${changed.length} 个文件，共读过 ${totalReads} 个）`];
	for (const item of changed) {
		const label = item.kind === "read-deleted" ? "已读文件已删除" : "已读变化";
		const detail = item.kind === "read-deleted" ? "读取于 " + formatClock(item.readAt) : `读取于 ${formatClock(item.readAt)}，磁盘已修改`;
		lines.push(`  ${pad(truncatePath(item.path, 32), 34)}${pad(label, 14)}${detail}`);
	}
	return lines;
}

function renderWriteSection(records: readonly ChangeRecord[]): string[] {
	if (records.length === 0) return ["本会话写入（0 个文件）"];
	const calls = records.reduce((sum, item) => sum + item.calls, 0);
	const failures = records.reduce((sum, item) => sum + item.failures, 0);
	const lines = [
		`本会话写入（${records.length} 个文件，write/edit 共 ${calls} 次调用${failures > 0 ? `，失败 ${failures} 次` : ""}）`,
	];
	for (const record of records) {
		const suffix = record.failures > 0 ? `  失败 ${record.failures} 次` : "";
		lines.push(
			`  ${pad(truncatePath(record.path, 32), 34)}${pad(record.tool, 6)}${pad(`${record.calls} 次`, 8)}+${record.added} −${record.removed}${suffix}`,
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
	if (options.drift.length === 0 && options.records.length === 0) {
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
	return `${path} 在本次写入后被外部修改（当前内容与快照不一致）。确认要覆盖回滚吗？`;
}

/** 无可回滚内容 */
export function renderNoUndo(): string {
	return "本会话没有可回滚的写入记录。";
}

/** 重读结果 */
export function renderRefreshResult(paths: readonly string[]): string {
	return `已让模型重新读取 ${paths.length} 个变化文件：${paths.join("、")}。`;
}
