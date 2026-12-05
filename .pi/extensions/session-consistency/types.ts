/**
 * session-consistency 共享数据结构
 *
 * 字段定义见需求文档第 4.3 节。实现中在此之上补充了两处内部字段，
 * 用于回滚后精确扣减统计（需求文档 4.3 的 SnapshotEntry 只描述路径与内容）：
 * - SnapshotEntry.factId：快照对应的那一次写入记录
 * - WriteFact：单次写入的事实，按路径聚合后得到 ChangeRecord
 */

/** 一次 read 之后的文件指纹，写入会话自定义条目，跨会话保留 */
export interface ReadFingerprint {
	/** 相对 cwd 的正斜杠路径 */
	path: string;
	/** 文件内容 sha256 */
	hash: string;
	/** 字节数 */
	size: number;
	/** 记录时间戳 */
	at: number;
	/** 对应的工具调用 id */
	toolCallId: string;
}

/** 单次写入的事实，聚合前的原始记录 */
export interface WriteFact {
	id: number;
	path: string;
	tool: "write" | "edit";
	/** edit 的替换处数，write 记为 0 */
	replacements: number;
	isError: boolean;
	added: number;
	removed: number;
	at: number;
}

/** 按路径聚合后的写入记录，用于面板与状态行 */
export interface ChangeRecord {
	path: string;
	/** 最近一次写入使用的工具 */
	tool: "write" | "edit";
	calls: number;
	replacements: number;
	failures: number;
	added: number;
	removed: number;
	lastAt: number;
}

/** 写入前内容的快照，回滚时使用 */
export interface SnapshotEntry {
	path: string;
	/** 写入前内容，null 表示写入前文件不存在 */
	before: string | null;
	/** 写入后内容，回滚前用于一致性比较 */
	after: string | null;
	at: number;
	/** 对应的写入事实 id */
	factId: number;
}

/** 变化分类 */
export type DriftKind = "read-changed" | "read-deleted" | "read-unchanged";

/** 恢复会话时对一条读指纹的检查结果 */
export interface DriftItem {
	path: string;
	kind: DriftKind;
	readAt: number;
}

/** 会话自定义条目的 customType */
export const READ_ENTRY_TYPE = "consistency/read";

/** 状态行使用的 key */
export const STATUS_KEY = "session-consistency";
/** 面板使用的 key */
export const PANEL_KEY = "session-consistency-panel";
