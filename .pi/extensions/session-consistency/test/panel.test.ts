import assert from "node:assert/strict";
import { test } from "node:test";
import {
	renderNoUndo,
	renderConflictPrompt,
	renderPanel,
	renderStatus,
	renderUndoResult,
	truncatePath,
} from "../panel.ts";
import type { ChangeRecord, DriftItem } from "../types.ts";

function record(path: string, over: Partial<ChangeRecord> = {}): ChangeRecord {
	return { path, tool: "edit", calls: 1, replacements: 1, failures: 0, added: 1, removed: 0, lastAt: 1, ...over };
}

test("状态行：无内容时显示 0", () => {
	assert.equal(renderStatus({ files: 0, added: 0, removed: 0, staleReads: 0 }), "写入 0 文件 +0 −0 · 已读变化 0");
});

test("截断：保留两级目录，中文路径按终端列计算", () => {
	const result = truncatePath("很长很长很长很长的前缀/a/b/file.ts", 20);
	assert.ok(result.endsWith("a/b/file.ts"));
	assert.ok([...result].reduce((n, c) => n + (/\p{Script=Han}/u.test(c) ? 2 : 1), 0) <= 20);
	assert.equal(truncatePath("long.txt", 1), "…");
});

test("面板：有读取且文件未变化时仍显示读取总数", () => {
	const lines = renderPanel({ drift: [], reads: 1, records: [], baseline: "base" });
	assert.ok(lines.includes("已读变化（0 个文件，共读过 1 个）"));
	assert.ok(lines.includes("本会话写入（0 个文件，write/edit 共 0 次调用，失败 0 次）"));
});

test("面板：路径排序，中文列及失败次数对齐", () => {
	const records = [
		record("中文.ts", { failures: 1, calls: 25 }),
		record("a.ts", { failures: 1, added: 123 }),
	];
	const rows = renderPanel({ drift: [], reads: 0, records, baseline: "base" })
		.filter((line) => line.startsWith("  "));
	assert.match(rows[0], /^  a\.ts/);
	assert.match(rows[1], /^  中文\.ts/);
	const column = (row: string, marker: string) =>
		[...row.slice(0, row.indexOf(marker))].reduce((n, c) => n + (c.charCodeAt(0) > 0x2e80 ? 2 : 1), 0);
	assert.equal(column(rows[0], "+"), column(rows[1], "+"));
	assert.equal(column(rows[0], "失败"), column(rows[1], "失败"));
	assert.equal(records[0].path, "中文.ts");
});

test("面板：组合重音和 ZWJ emoji 的数值及失败列对齐", () => {
	const paths = [
		{ path: "ascii.ts", columns: 8 },
		{ path: "中文.ts", columns: 7 },
		{ path: "Cafe\u0301.ts", columns: 7 },
		{ path: "👩‍💻.ts", columns: 5 },
	];
	const records = paths.map(({ path }) => record(path, { removed: 1, failures: 1 }));
	const lines = renderPanel({ drift: [], reads: 0, records, baseline: "base" });
	for (const { path, columns } of paths) {
		const prefix = `  ${path}`;
		const line = lines.find((row) => row.startsWith(prefix));
		assert.ok(line, path);
		assert.equal(line.slice(prefix.length), `${" ".repeat(34 - columns)}edit   1 次    +1 −1  失败 1 次`, path);
	}
});

test("截断：文件名后缀保留完整字素", () => {
	assert.equal(truncatePath("prefix/e\u0301", 2), "…e\u0301");
	assert.equal(truncatePath("prefix/👩‍💻", 3), "…👩‍💻");
	assert.equal(truncatePath("prefix/👩‍💻", 2), "…");
});

test("面板：按需求第 4.4 节对齐，删除行带读取时间", () => {
	const drift: DriftItem[] = [
		{ path: "demo/notes.md", kind: "read-deleted", readAt: new Date(2026, 11, 3, 11, 38).getTime() },
		{ path: "demo/handoff.txt", kind: "read-changed", readAt: new Date(2026, 11, 3, 11, 42).getTime() },
		{ path: "demo/unchanged.md", kind: "read-unchanged", readAt: 0 },
	];
	const records = [
		record("src/agent-loop.ts", { calls: 2, failures: 1, added: 2, removed: 1 }),
		record("demo.txt", { calls: 3, added: 4, removed: 2 }),
	];
	assert.deepEqual(renderPanel({ drift, reads: 3, records, baseline: "1e0fe20" }), [
		"会话一致性（基线 1e0fe20）",
		"",
		"已读变化（2 个文件，共读过 3 个）",
		"  demo/handoff.txt                  已读变化        读取于 11:42，磁盘已修改",
		"  demo/notes.md                     已读文件已删除  读取于 11:38",
		"",
		"本会话写入（2 个文件，write/edit 共 5 次调用，失败 1 次）",
		"  demo.txt                          edit   3 次    +4 −2",
		"  src/agent-loop.ts                 edit   2 次    +2 −1  失败 1 次",
	]);
});

test("回滚冲突提示与需求第 4.4 节逐字一致", () => {
	assert.equal(
		renderConflictPrompt("demo.txt"),
		"demo.txt 在本次写入后被外部修改（当前 hash 与快照不一致）。确认要覆盖回滚吗？",
	);
});

test("状态行：有写入与已读变化", () => {
	assert.equal(renderStatus({ files: 2, added: 6, removed: 1, staleReads: 1 }), "写入 2 文件 +6 −1 · 已读变化 1");
});

test("面板：完全没内容时输出空状态文案", () => {
	const lines = renderPanel({ drift: [], reads: 0, records: [], baseline: "1e0fe20" });
	assert.equal(lines.length, 1);
	assert.match(lines[0], /本会话没有读取或写入文件/);
});

test("面板：两个分区标题都在，且写入行包含工具、次数与增删", () => {
	const drift: DriftItem[] = [{ path: "demo/handoff.txt", kind: "read-changed", readAt: Date.now() }];
	const records = [record("demo.txt", { calls: 3, added: 4, removed: 2 })];
	const lines = renderPanel({ drift, reads: 3, records, baseline: "1e0fe20" }).join("\n");
	assert.match(lines, /已读变化（1 个文件，共读过 3 个）/);
	assert.match(lines, /本会话写入（1 个文件/);
	assert.match(lines, /demo\.txt/);
	assert.match(lines, /edit/);
	assert.match(lines, /3 次/);
	assert.match(lines, /\+4 −2/);
});

test("面板：失败次数出现在写入分区标题里", () => {
	const lines = renderPanel({ drift: [], reads: 0, records: [record("a.ts", { failures: 1 })], baseline: "1e0fe20" }).join("\n");
	assert.match(lines, /失败 1 次/);
});

test("截断：短路径原样返回", () => {
	assert.equal(truncatePath("a.txt", 60), "a.txt");
});

test("截断：长路径中间截断且保留文件名", () => {
	const path = "packages/coding-agent/src/core/tools/very/long/path/read-util.ts";
	const out = truncatePath(path, 40);
	assert.ok(out.length <= 42, `截断后长度应不超过 42，实际 ${out.length}`);
	assert.ok(out.endsWith("read-util.ts"), `应以文件名结尾，实际 ${out}`);
	assert.ok(out.includes("…"), "应包含省略号");
});

test("回滚结果与空状态文案", () => {
	assert.match(renderUndoResult("demo.txt", 4, 2, 1), /已回滚 demo\.txt（\+4 −2）/);
	assert.match(renderUndoResult("demo.txt", 4, 2, 1), /剩余可回滚 1 步/);
	assert.equal(renderNoUndo(), "本会话没有可回滚的写入记录。");
});
