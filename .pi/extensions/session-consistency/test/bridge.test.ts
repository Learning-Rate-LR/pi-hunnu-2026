import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
	buildExternalState,
	describeDrift,
	describeWrite,
	readNewCommand,
	sendExternalCommand,
	writeExternalState,
} from "../bridge.ts";
import { addWrite, createLedger, pushSnapshot, recordRead, setDrift } from "../ledger.ts";

test("buildExternalState：把状态行、已读变化与写入记录导出成面板能读的 JSON", () => {
	const ledger = createLedger();
	recordRead(ledger, { path: "a.txt", hash: "h", size: 1, at: 10, toolCallId: "c1" });
	recordRead(ledger, { path: "b.txt", hash: "h", size: 1, at: 11, toolCallId: "c2" });
	const fact = addWrite(ledger, { path: "demo.txt", tool: "edit", replacements: 1, isError: false, added: 2, removed: 1, at: 12 });
	pushSnapshot(ledger, { path: "demo.txt", before: "a\n", after: "b\n", at: 12, factId: fact });
	setDrift(ledger, [
		{ path: "a.txt", kind: "read-changed", readAt: 10 },
		{ path: "b.txt", kind: "read-unchanged", readAt: 11 },
	]);

	const state = buildExternalState(ledger, "已回滚 demo.txt");
	assert.equal(state.status, "写入 1 文件 +2 −1 · 已读变化 1");
	assert.equal(state.reads, 2);
	assert.equal(state.staleReads, 1);
	assert.equal(state.undoable, 1);
	assert.equal(state.drift.length, 1, "未变化的文件不导出到面板的变化列表");
	assert.equal(state.drift[0].path, "a.txt");
	assert.equal(state.writes.length, 1);
	assert.equal(state.writes[0].calls, 1);
	assert.equal(state.lastMessage, "已回滚 demo.txt");
});

test("命令桥：写完状态文件可以读回，命令只消费一次", () => {
	const dir = mkdtempSync(join(tmpdir(), "consistency-bridge-"));
	const statePath = join(dir, "state.json");
	const commandPath = join(dir, "cmd.json");
	try {
		const ledger = createLedger();
		writeExternalState(buildExternalState(ledger, ""), statePath);
		assert.equal(readNewCommand(0, commandPath), undefined, "没有命令文件时返回 undefined");

		sendExternalCommand("undo", commandPath);
		const first = readNewCommand(0, commandPath);
		assert.ok(first);
		assert.equal(first.command, "undo");
		assert.equal(readNewCommand(first.seq, commandPath), undefined, "相同 seq 不再重复执行");

		sendExternalCommand("refresh", commandPath);
		const second = readNewCommand(0, commandPath);
		assert.ok(second);
		assert.equal(second.command, "refresh");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("面板文案：变化与写入各翻译成一行", () => {
	assert.equal(describeDrift({ path: "a.txt", kind: "read-changed" }), "a.txt（已修改）");
	assert.equal(describeDrift({ path: "b.txt", kind: "read-deleted" }), "b.txt（已删除）");
	assert.equal(
		describeWrite({ path: "demo.txt", tool: "edit", calls: 3, replacements: 3, failures: 1, added: 4, removed: 2, lastAt: 1 }),
		"demo.txt  edit 3 次  +4 −2 失败 1 次",
	);
});
