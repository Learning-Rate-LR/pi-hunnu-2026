import type { ChangeRecord, DriftItem, ReadFingerprint, SnapshotEntry, WriteFact } from "./types.ts";

/**
 * 记录模块：读指纹、写入事实、快照栈、变化结果。
 *
 * 纯内存数据结构，不读写文件系统，便于单元测试。
 * 文件系统的读写与指纹计算在 detect.ts，展示在 panel.ts。
 */
export interface Ledger {
	/** 读指纹，按路径保留最新一条 */
	reads: Map<string, ReadFingerprint>;
	/** 写入事实，按发生顺序追加 */
	facts: WriteFact[];
	/** 快照栈，后进先出 */
	snapshots: SnapshotEntry[];
	/** 最近一次变化检测的结果 */
	drift: DriftItem[];
	/** 事实 id 分配器 */
	nextId: number;
}

export function createLedger(): Ledger {
	return { reads: new Map(), facts: [], snapshots: [], drift: [], nextId: 1 };
}

/** 从会话条目恢复读指纹；同一路径以 at 更大者为准 */
export function restoreReads(ledger: Ledger, list: readonly ReadFingerprint[]): void {
	for (const item of list) recordRead(ledger, item);
}

/** 记录一次 read 的指纹 */
export function recordRead(ledger: Ledger, fingerprint: ReadFingerprint): void {
	const previous = ledger.reads.get(fingerprint.path);
	if (previous && previous.at > fingerprint.at) return;
	ledger.reads.set(fingerprint.path, fingerprint);
}

/** 追加一条写入事实，返回分配到的 id */
export function addWrite(ledger: Ledger, fact: Omit<WriteFact, "id">): number {
	const id = ledger.nextId++;
	ledger.facts.push({ ...fact, id });
	return id;
}

/** 压入一条快照；同一路径连续写入时按栈顺序保留 */
export function pushSnapshot(ledger: Ledger, snapshot: SnapshotEntry): void {
	ledger.snapshots.push(snapshot);
}

/** 取出最近一条快照与对应的写入事实，不出栈 */
export function peekLastWrite(ledger: Ledger): { snapshot: SnapshotEntry; fact: WriteFact | undefined } | undefined {
	const snapshot = ledger.snapshots[ledger.snapshots.length - 1];
	if (!snapshot) return undefined;
	return { snapshot, fact: ledger.facts.find((item) => item.id === snapshot.factId) };
}

/** 提交回滚：移除最近一条快照与其写入事实 */
export function commitUndo(ledger: Ledger, snapshot: SnapshotEntry): void {
	const index = ledger.snapshots.indexOf(snapshot);
	if (index >= 0) ledger.snapshots.splice(index, 1);
	const factIndex = ledger.facts.findIndex((item) => item.id === snapshot.factId);
	if (factIndex >= 0) ledger.facts.splice(factIndex, 1);
}

/** 取消回滚：把快照与事实放回原位（调用方在确认框中选择"不覆盖"时使用） */
export function cancelUndo(ledger: Ledger, snapshot: SnapshotEntry, fact: WriteFact | undefined): void {
	// peekLastWrite 只读取不弹栈，正常路径下快照仍在原位；
	// 只有调用方确实弹过栈时才需要放回，否则同一份快照会重复入栈，让可回滚步数虚增一步。
	const present = ledger.snapshots.some(
		(item) => item === snapshot || (item.factId === snapshot.factId && item.at === snapshot.at),
	);
	if (!present) ledger.snapshots.push(snapshot);
	if (fact && !ledger.facts.some((item) => item.id === fact.id)) {
		ledger.facts.push(fact);
		ledger.facts.sort((a, b) => a.id - b.id);
	}
}

/** 按路径聚合写入事实；最近修改的排在前面 */
export function aggregateWrites(ledger: Ledger): ChangeRecord[] {
	const byPath = new Map<string, ChangeRecord>();
	for (const fact of ledger.facts) {
		const record = byPath.get(fact.path);
		if (!record) {
			byPath.set(fact.path, {
				path: fact.path,
				tool: fact.tool,
				calls: 1,
				replacements: fact.replacements,
				failures: fact.isError ? 1 : 0,
				added: fact.added,
				removed: fact.removed,
				lastAt: fact.at,
			});
			continue;
		}
		record.calls += 1;
		record.replacements += fact.replacements;
		record.failures += fact.isError ? 1 : 0;
		record.added += fact.added;
		record.removed += fact.removed;
		if (fact.at >= record.lastAt) {
			record.lastAt = fact.at;
			record.tool = fact.tool;
		}
	}
	return [...byPath.values()].sort((a, b) => b.lastAt - a.lastAt);
}

/** 汇总面板与状态行需要的数字 */
export function summarize(ledger: Ledger): { files: number; calls: number; failures: number; added: number; removed: number; staleReads: number; undoable: number } {
	const records = aggregateWrites(ledger);
	let calls = 0;
	let failures = 0;
	let added = 0;
	let removed = 0;
	for (const record of records) {
		calls += record.calls;
		failures += record.failures;
		added += record.added;
		removed += record.removed;
	}
	return {
		files: records.length,
		calls,
		failures,
		added,
		removed,
		staleReads: ledger.drift.filter((item) => item.kind !== "read-unchanged").length,
		undoable: ledger.snapshots.length,
	};
}

/** 记录一次变化检测结果 */
export function setDrift(ledger: Ledger, drift: readonly DriftItem[]): void {
	ledger.drift = [...drift];
}

/** 新建会话时清空本次运行的记录；读指纹由会话条目决定，这里一并清掉索引 */
export function resetSession(ledger: Ledger): void {
	ledger.reads.clear();
	ledger.facts.length = 0;
	ledger.snapshots.length = 0;
	ledger.drift = [];
}
