import assert from "node:assert/strict";
import { test } from "node:test";
import {
	addWrite,
	aggregateWrites,
	cancelUndo,
	commitUndo,
	createLedger,
	peekLastWrite,
	pushSnapshot,
	recordRead,
	resetSession,
	setDrift,
	summarize,
} from "../ledger.ts";
import type { ReadFingerprint } from "../types.ts";

function fingerprint(path: string, at: number, hash = "h-" + path): ReadFingerprint {
	return { path, hash, size: 10, at, toolCallId: "call-" + at };
}

test("recordRead 同一路径保留最新一次", () => {
	const ledger = createLedger();
	recordRead(ledger, fingerprint("a.txt", 100, "old"));
	recordRead(ledger, fingerprint("a.txt", 200, "new"));
	recordRead(ledger, fingerprint("a.txt", 150, "middle"));
	assert.equal(ledger.reads.size, 1);
	assert.equal(ledger.reads.get("a.txt")?.hash, "new");
});

test("aggregateWrites 按路径合并调用次数、替换处数、失败与增删行", () => {
	const ledger = createLedger();
	addWrite(ledger, { path: "demo.txt", tool: "edit", replacements: 2, isError: false, added: 3, removed: 1, at: 10 });
	addWrite(ledger, { path: "demo.txt", tool: "edit", replacements: 1, isError: true, added: 0, removed: 0, at: 20 });
	addWrite(ledger, { path: "note.md", tool: "write", replacements: 0, isError: false, added: 5, removed: 0, at: 30 });

	const records = aggregateWrites(ledger);
	assert.equal(records.length, 2);
	const demo = records.find((item) => item.path === "demo.txt");
	assert.ok(demo);
	assert.equal(demo.calls, 2);
	assert.equal(demo.replacements, 3);
	assert.equal(demo.failures, 1);
	assert.equal(demo.added, 3);
	assert.equal(demo.removed, 1);
	assert.equal(demo.lastAt, 20);

	// 最近修改的排在前面
	assert.equal(records[0].path, "note.md");
});

test("快照入栈、peek 与 commitUndo 后统计同步扣减", () => {
	const ledger = createLedger();
	const factA = addWrite(ledger, { path: "demo.txt", tool: "edit", replacements: 1, isError: false, added: 2, removed: 1, at: 10 });
	const factB = addWrite(ledger, { path: "demo.txt", tool: "edit", replacements: 1, isError: false, added: 4, removed: 0, at: 20 });
	pushSnapshot(ledger, { path: "demo.txt", before: "a\n", after: "a\nb\n", at: 10, factId: factA });
	pushSnapshot(ledger, { path: "demo.txt", before: "a\nb\n", after: "a\nb\nc\n", at: 20, factId: factB });

	assert.equal(summarize(ledger).undoable, 2);
	assert.equal(summarize(ledger).added, 6);

	const candidate = peekLastWrite(ledger);
	assert.ok(candidate);
	assert.equal(candidate.snapshot.at, 20);
	assert.equal(candidate.fact?.id, factB);

	commitUndo(ledger, candidate.snapshot);
	assert.equal(summarize(ledger).undoable, 1);
	assert.equal(summarize(ledger).added, 2);
	assert.equal(aggregateWrites(ledger)[0].calls, 1);

	// commitUndo 后最近一条快照回到第一次写入
	const next = peekLastWrite(ledger);
	assert.ok(next);
	assert.equal(next.snapshot.at, 10);
});

test("cancelUndo 把快照与事实放回原位", () => {
	const ledger = createLedger();
	const fact = addWrite(ledger, { path: "demo.txt", tool: "write", replacements: 0, isError: false, added: 1, removed: 0, at: 10 });
	pushSnapshot(ledger, { path: "demo.txt", before: null, after: "x\n", at: 10, factId: fact });

	const candidate = peekLastWrite(ledger);
	assert.ok(candidate);
	commitUndo(ledger, candidate.snapshot);
	assert.equal(summarize(ledger).undoable, 0);
	assert.equal(summarize(ledger).files, 0);

	cancelUndo(ledger, candidate.snapshot, candidate.fact);
	assert.equal(summarize(ledger).undoable, 1);
	assert.equal(summarize(ledger).files, 1);
	assert.equal(peekLastWrite(ledger)?.snapshot.at, 10);
});

test("setDrift 只把变化与已删除计入状态行", () => {
	const ledger = createLedger();
	setDrift(ledger, [
		{ path: "a.txt", kind: "read-changed", readAt: 1 },
		{ path: "b.txt", kind: "read-deleted", readAt: 2 },
		{ path: "c.txt", kind: "read-unchanged", readAt: 3 },
	]);
	assert.equal(summarize(ledger).staleReads, 2);
});

test("resetSession 清空读取、写入、快照与变化结果", () => {
	const ledger = createLedger();
	recordRead(ledger, fingerprint("a.txt", 1));
	const fact = addWrite(ledger, { path: "a.txt", tool: "edit", replacements: 1, isError: false, added: 1, removed: 1, at: 1 });
	pushSnapshot(ledger, { path: "a.txt", before: "a\n", after: "b\n", at: 1, factId: fact });
	setDrift(ledger, [{ path: "a.txt", kind: "read-changed", readAt: 1 }]);

	resetSession(ledger);

	assert.equal(ledger.reads.size, 0);
	assert.equal(ledger.facts.length, 0);
	assert.equal(ledger.snapshots.length, 0);
	assert.equal(ledger.drift.length, 0);
	assert.equal(peekLastWrite(ledger), undefined);
});

test("cancelUndo 幂等：确认框选不覆盖后快照不会重复入栈", () => {
	const ledger = createLedger();
	const fact = addWrite(ledger, { path: "demo.txt", tool: "write", replacements: 0, isError: false, added: 1, removed: 0, at: 10 });
	pushSnapshot(ledger, { path: "demo.txt", before: null, after: "x\n", at: 10, factId: fact });

	// peekLastWrite 不出栈：调用方在拒绝回滚时快照本来还在栈里
	const candidate = peekLastWrite(ledger);
	assert.ok(candidate);
	assert.equal(summarize(ledger).undoable, 1);

	cancelUndo(ledger, candidate.snapshot, candidate.fact);
	cancelUndo(ledger, candidate.snapshot, candidate.fact);

	assert.equal(ledger.snapshots.length, 1);
	assert.equal(summarize(ledger).undoable, 1);
	assert.equal(summarize(ledger).files, 1);
});

