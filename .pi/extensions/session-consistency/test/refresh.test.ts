import assert from "node:assert/strict";
import { test } from "node:test";
import { buildRefreshMessage, pickDriftTargets } from "../refresh.ts";
import type { DriftItem } from "../types.ts";

const drift: DriftItem[] = [
	{ path: "changed.txt", kind: "read-changed", readAt: 3 },
	{ path: "same.txt", kind: "read-unchanged", readAt: 2 },
	{ path: "deleted.txt", kind: "read-deleted", readAt: 1 },
	{ path: "changed.txt", kind: "read-changed", readAt: 0 },
];

test("pickDriftTargets：过滤未变化并按路径去重", () => {
	assert.deepEqual(
		pickDriftTargets(drift).map((item) => `${item.path}:${item.kind}`),
		["changed.txt:read-changed", "deleted.txt:read-deleted"],
	);
});

test("buildRefreshMessage：包含修改、删除与不修改文件约束", () => {
	const message = buildRefreshMessage(pickDriftTargets(drift));
	assert.match(message, /changed\.txt（已修改）/);
	assert.match(message, /deleted\.txt（已删除）/);
	assert.match(message, /请使用 read 工具重新读取仍然存在的文件/);
	assert.match(message, /不要修改文件/);
	assert.equal(buildRefreshMessage([]), "");
});
