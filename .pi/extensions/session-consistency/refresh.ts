import type { DriftItem } from "./types.ts";

/** 只保留需要模型重新读取的变化，同一路径最多返回一次 */
export function pickDriftTargets(drift: readonly DriftItem[]): DriftItem[] {
	const seen = new Set<string>();
	const targets: DriftItem[] = [];
	for (const item of drift) {
		if (item.kind === "read-unchanged" || seen.has(item.path)) continue;
		seen.add(item.path);
		targets.push(item);
	}
	return targets;
}

/** 组装追加到会话中的用户消息 */
export function buildRefreshMessage(targets: readonly DriftItem[]): string {
	if (targets.length === 0) return "";
	const lines = [
		"磁盘上的以下文件在本次会话读取后发生了变化或已被删除：",
		...targets.map(
			(item) => `- ${item.path}（${item.kind === "read-deleted" ? "已删除" : "已修改"}）`,
		),
		"",
		"请使用 read 工具重新读取仍然存在的文件，并以最新内容为准回答。已删除的文件无需读取，请明确说明。不要修改文件。",
	];
	return lines.join("\n");
}
