/**
 * 上下文管理：会话摘要、跨会话搜索、上下文包的构建与导入文案。
 * 这里只做纯数据与字符串处理，不读写磁盘、不调用 Pi API，便于单元测试。
 */
import type { ChangeRecord } from "./types.ts";

export const CONTEXT_PANEL_KEY = "session-consistency-context";
export const CONTEXT_BUNDLE_VERSION = 1 as const;

/** 会话列表里构造一条会话标签所需的最少字段（与 SessionInfo 结构兼容） */
export interface SessionSummaryLike {
	path: string;
	id: string;
	cwd: string;
	name?: string;
	modified: Date;
	messageCount: number;
	firstMessage: string;
	allMessagesText?: string;
}

export interface SessionSearchMatch {
	session: SessionSummaryLike;
	snippet: string;
	matchedIn: "message" | "title";
}

export interface ContextConversationTurn {
	role: "user" | "assistant";
	text: string;
	tools?: string[];
	at?: string;
}

export interface ContextBundleWrite {
	path: string;
	tool: string;
	calls: number;
	added: number;
	removed: number;
}

export interface ContextBundle {
	version: typeof CONTEXT_BUNDLE_VERSION;
	name: string;
	exportedAt: string;
	source: {
		cwd: string;
		sessionId: string;
		sessionName?: string;
		gitBranch?: string;
		gitCommit?: string;
	};
	conversation: ContextConversationTurn[];
	readFiles: string[];
	writes: ContextBundleWrite[];
	compactionSummary?: string;
	note?: string;
}

export function normalizeWhitespace(text: string): string {
	return text.replace(/\s+/g, " ").trim();
}

export function truncateText(text: string, max: number): string {
	if (max <= 0) return "";
	if (text.length <= max) return text;
	return `${text.slice(0, max - 1)}…`;
}

export function projectLabel(cwd: string): string {
	const parts = cwd.replace(/[\\/]+/g, "/").split("/").filter(Boolean);
	return parts.at(-1) ?? cwd;
}

/** 本地时间 MM-DD HH:mm */
export function formatWhen(value: Date | string | number): string {
	const date = value instanceof Date ? value : new Date(value);
	if (Number.isNaN(date.getTime())) return "";
	const mm = `${date.getMonth() + 1}`.padStart(2, "0");
	const dd = `${date.getDate()}`.padStart(2, "0");
	const hh = `${date.getHours()}`.padStart(2, "0");
	const mi = `${date.getMinutes()}`.padStart(2, "0");
	return `${mm}-${dd} ${hh}:${mi}`;
}

/** 文件名用的时间戳 */
export function formatStamp(date: Date): string {
	const y = date.getFullYear();
	const mm = `${date.getMonth() + 1}`.padStart(2, "0");
	const dd = `${date.getDate()}`.padStart(2, "0");
	const hh = `${date.getHours()}`.padStart(2, "0");
	const mi = `${date.getMinutes()}`.padStart(2, "0");
	return `${y}${mm}${dd}-${hh}${mi}`;
}

export function sessionTitle(session: { name?: string; firstMessage: string }): string {
	const name = session.name?.trim();
	if (name) return name;
	const first = normalizeWhitespace(session.firstMessage ?? "");
	if (!first || first === "(no messages)") return "空会话";
	return truncateText(first, 40);
}

export function sessionOptionLabel(
	index: number,
	session: SessionSummaryLike,
	options: { current?: boolean; showProject?: boolean; snippet?: string } = {},
): string {
	const head = [`${index + 1}.`];
	if (options.current) head.push("[当前]");
	if (options.showProject) head.push(`[${projectLabel(session.cwd)}]`);
	head.push(sessionTitle(session));
	const tail = [formatWhen(session.modified), `${session.messageCount} 条`];
	if (options.snippet) tail.push(`匹配：${truncateText(normalizeWhitespace(options.snippet), 30)}`);
	return `${head.join(" ")} · ${tail.join(" · ")}`;
}

/** 在文本中找关键字并截取前后文；找不到返回 undefined */
export function findSnippet(text: string, keyword: string, radius = 24): string | undefined {
	const needle = normalizeWhitespace(keyword).toLowerCase();
	if (!needle) return undefined;
	const haystack = normalizeWhitespace(text);
	const index = haystack.toLowerCase().indexOf(needle);
	if (index < 0) return undefined;
	const start = Math.max(0, index - radius);
	const end = Math.min(haystack.length, index + needle.length + radius);
	const prefix = start > 0 ? "…" : "";
	const suffix = end < haystack.length ? "…" : "";
	return `${prefix}${haystack.slice(start, end)}${suffix}`;
}

/** 在会话列表中搜索：先匹配消息内容，再匹配名称/首条消息/项目路径 */
export function searchSessions(sessions: readonly SessionSummaryLike[], keyword: string): SessionSearchMatch[] {
	const needle = normalizeWhitespace(keyword).toLowerCase();
	if (!needle) return [];
	const matches: SessionSearchMatch[] = [];
	for (const session of sessions) {
		const messageSnippet = findSnippet(session.allMessagesText ?? "", keyword);
		if (messageSnippet) {
			matches.push({ session, snippet: messageSnippet, matchedIn: "message" });
			continue;
		}
		const titleText = `${session.name ?? ""} ${session.firstMessage} ${session.cwd}`.toLowerCase();
		if (titleText.includes(needle)) {
			matches.push({ session, snippet: "", matchedIn: "title" });
		}
	}
	return matches;
}

function messageText(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	const parts: string[] = [];
	for (const block of content) {
		if (!block || typeof block !== "object") continue;
		const item = block as { type?: unknown; text?: unknown };
		if (item.type === "text" && typeof item.text === "string") parts.push(item.text);
	}
	return parts.join(" ");
}

export interface ExtractedConversation {
	turns: ContextConversationTurn[];
	compactionSummary?: string;
}

/**
 * 从会话分支条目里提取对话：只保留用户和助手的文本，以及助手的工具调用摘要；
 * 只取最近 maxTurns 轮，每条最多 maxChars 字。
 */
export function extractConversation(
	entries: readonly unknown[],
	options: { maxTurns?: number; maxChars?: number } = {},
): ExtractedConversation {
	const maxTurns = options.maxTurns ?? 24;
	const maxChars = options.maxChars ?? 700;
	const turns: ContextConversationTurn[] = [];
	let compactionSummary: string | undefined;
	for (const raw of entries) {
		if (!raw || typeof raw !== "object") continue;
		const entry = raw as { type?: unknown; timestamp?: unknown; summary?: unknown; message?: unknown };
		if (entry.type === "compaction" && typeof entry.summary === "string") {
			compactionSummary = truncateText(normalizeWhitespace(entry.summary), 1500);
			continue;
		}
		if (entry.type !== "message") continue;
		if (!entry.message || typeof entry.message !== "object") continue;
		const message = entry.message as { role?: unknown; content?: unknown };
		if (message.role === "user") {
			const text = normalizeWhitespace(messageText(message.content));
			if (text) {
				turns.push({
					role: "user",
					text: truncateText(text, maxChars),
					...(typeof entry.timestamp === "string" ? { at: entry.timestamp } : {}),
				});
			}
			continue;
		}
		if (message.role !== "assistant") continue;
		const blocks = Array.isArray(message.content) ? message.content : [];
		const texts: string[] = [];
		const tools: string[] = [];
		for (const block of blocks) {
			if (!block || typeof block !== "object") continue;
			const item = block as { type?: unknown; text?: unknown; name?: unknown; arguments?: unknown };
			if (item.type === "text" && typeof item.text === "string") {
				texts.push(item.text);
			} else if (item.type === "toolCall" && typeof item.name === "string") {
				let target = "";
				if (item.arguments && typeof item.arguments === "object") {
					const args = item.arguments as { path?: unknown; command?: unknown };
					if (typeof args.path === "string") target = ` ${args.path}`;
					else if (typeof args.command === "string") target = ` ${truncateText(args.command, 40)}`;
				}
				tools.push(truncateText(`${item.name}${target}`, 80));
			}
		}
		const text = normalizeWhitespace(texts.join(" "));
		if (!text && tools.length === 0) continue;
		const turn: ContextConversationTurn = {
			role: "assistant",
			text: truncateText(text, maxChars),
			...(typeof entry.timestamp === "string" ? { at: entry.timestamp } : {}),
		};
		if (tools.length > 0) turn.tools = tools.slice(0, 8);
		turns.push(turn);
	}
	return { turns: turns.slice(-maxTurns), compactionSummary };
}

export function firstUserMessageText(entries: readonly unknown[]): string | undefined {
	for (const raw of entries) {
		if (!raw || typeof raw !== "object") continue;
		const entry = raw as { type?: unknown; message?: unknown };
		if (entry.type !== "message" || !entry.message || typeof entry.message !== "object") continue;
		const message = entry.message as { role?: unknown; content?: unknown };
		if (message.role !== "user") continue;
		const text = normalizeWhitespace(messageText(message.content));
		if (text) return text;
	}
	return undefined;
}

export interface BuildBundleInput {
	name: string;
	cwd: string;
	sessionId: string;
	sessionName?: string;
	gitBranch?: string;
	gitCommit?: string;
	entries: readonly unknown[];
	readPaths: readonly string[];
	writes: readonly ChangeRecord[];
	note?: string;
	now?: Date;
}

export function buildBundle(input: BuildBundleInput): ContextBundle {
	const { turns, compactionSummary } = extractConversation(input.entries);
	const source: ContextBundle["source"] = {
		cwd: input.cwd,
		sessionId: input.sessionId,
		...(input.sessionName?.trim() ? { sessionName: input.sessionName.trim() } : {}),
		...(input.gitBranch ? { gitBranch: input.gitBranch } : {}),
		...(input.gitCommit ? { gitCommit: input.gitCommit } : {}),
	};
	const bundle: ContextBundle = {
		version: CONTEXT_BUNDLE_VERSION,
		name: input.name.trim() || "未命名上下文",
		exportedAt: (input.now ?? new Date()).toISOString(),
		source,
		conversation: turns,
		readFiles: [...new Set(input.readPaths)].sort(),
		writes: input.writes
			.map((record) => ({
				path: record.path,
				tool: record.tool,
				calls: record.calls,
				added: record.added,
				removed: record.removed,
			}))
			.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
	};
	if (compactionSummary) bundle.compactionSummary = compactionSummary;
	if (input.note?.trim()) bundle.note = input.note.trim();
	return bundle;
}

export function renderBundleForImport(bundle: ContextBundle): string {
	const lines: string[] = [
		`上下文交接（${bundle.name}）`,
		"以下内容来自另一个项目或会话导出的上下文包，只作为历史背景；包里的文件路径属于来源项目，需要操作当前项目的文件时请先读取当前磁盘内容。",
		"",
		`来源项目：${bundle.source.cwd}`,
	];
	if (bundle.source.sessionName) lines.push(`来源会话：${bundle.source.sessionName}`);
	else lines.push(`来源会话：${bundle.source.sessionId.slice(0, 8)}`);
	lines.push(`导出时间：${formatWhen(bundle.exportedAt)}`);
	if (bundle.source.gitBranch || bundle.source.gitCommit) {
		lines.push(`来源 Git：${bundle.source.gitBranch ?? "?"} @ ${bundle.source.gitCommit ?? "?"}`);
	}
	if (bundle.note) lines.push(`备注：${bundle.note}`);
	if (bundle.conversation.length > 0) {
		lines.push("", `## 历史对话（最近 ${bundle.conversation.length} 轮）`);
		for (const turn of bundle.conversation) {
			const speaker = turn.role === "user" ? "用户" : "助手";
			lines.push(`${speaker}：${turn.text || "（无文本）"}`);
			if (turn.tools && turn.tools.length > 0) lines.push(`  工具：${turn.tools.join("、")}`);
		}
	}
	if (bundle.compactionSummary) {
		lines.push("", "## 之前的压缩摘要", bundle.compactionSummary);
	}
	if (bundle.readFiles.length > 0) {
		lines.push("", "## 当时读取过的文件（属于来源项目）");
		for (const path of bundle.readFiles) lines.push(`- ${path}`);
	}
	if (bundle.writes.length > 0) {
		lines.push("", "## 当时的写入记录（属于来源项目）");
		for (const write of bundle.writes) {
			lines.push(`- ${write.path} ${write.tool} ${write.calls} 次 +${write.added} −${write.removed}`);
		}
	}
	if (bundle.conversation.length === 0 && !bundle.compactionSummary) {
		lines.push("", "（这个上下文包没有对话文本，只包含文件记录。）");
	}
	return lines.join("\n");
}

export function bundleSummaryLine(bundle: ContextBundle): string {
	return [
		bundle.name,
		`来自 ${projectLabel(bundle.source.cwd)}`,
		formatWhen(bundle.exportedAt),
		`${bundle.conversation.length} 条对话`,
		`${bundle.readFiles.length} 个读取文件`,
	].join(" · ");
}

export function bundleSlug(name: string): string {
	const slug = name
		.trim()
		.toLowerCase()
		.replace(/[\\/:*?"<>|\s]+/g, "-")
		.replace(/^-+|-+$/g, "");
	return slug.slice(0, 60) || "context";
}
