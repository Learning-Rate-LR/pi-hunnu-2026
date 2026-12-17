/**
 * /ctx 上下文管理命令：解释器在终端里也能定位同一项目的会话、跨项目切换会话，
 * 并把当前会话的上下文导出/导入成上下文包。
 */
import { SessionManager } from "@earendil-works/pi-coding-agent";
import type { ExtensionAPI, ExtensionCommandContext, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
	CONTEXT_PANEL_KEY,
	bundleSummaryLine,
	buildBundle,
	firstUserMessageText,
	formatStamp,
	formatWhen,
	projectLabel,
	renderBundleForImport,
	searchSessions,
	sessionOptionLabel,
	sessionTitle,
	truncateText,
	type ContextBundle,
	type SessionSummaryLike,
} from "./context.ts";
import { findStoredBundle, listStoredBundles, saveBundle } from "./context-store.ts";
import type { ChangeRecord } from "./types.ts";

/** 测试或特殊部署时用这个环境变量指定“所有项目会话”的根目录 */
export const SESSIONS_ROOT_ENV = "PI_CONTEXT_SESSIONS_ROOT";

export interface ContextCommandState {
	readPaths: readonly string[];
	records: readonly ChangeRecord[];
	driftChanges: number;
	rollbackSteps: number;
}

export interface ContextCommandDeps {
	state: () => ContextCommandState;
	gitInfo?: (cwd: string) => { branch?: string; commit?: string };
	/** 上下文状态发生变化（命名、导出、导入等）后通知外部面板刷新 */
	changed?: () => void;
}

/** 桌面小面板使用的会话条目 */
export interface ExternalSessionInfo {
	path: string;
	project: string;
	title: string;
	when: string;
	messageCount: number;
	current: boolean;
	sameProject: boolean;
	snippet?: string;
}

/** 桌面小面板使用的上下文包条目 */
export interface ExternalBundleInfo {
	name: string;
	project: string;
	when: string;
	conversations: number;
	readFiles: number;
}

/** 导出给桌面小面板的上下文档（带在 bridge.ts 的状态 JSON 的 context 字段里） */
export interface ExternalContextState {
	sessionId: string;
	sessionName: string;
	sessionTitle: string;
	project: string;
	cwd: string;
	messageCount: number;
	sessions: ExternalSessionInfo[];
	bundles: ExternalBundleInfo[];
	search?: { keyword: string; results: ExternalSessionInfo[] };
}

const MAX_PICKER_ROWS = 60;

const HELP_LINES = [
	"/ctx                 打开或关闭上下文面板",
	"/ctx sessions        列出本项目的会话并选择切换",
	"/ctx all             列出所有项目的会话并选择切换",
	"/ctx search <关键字> 搜索会话内容并选择切换",
	"/ctx export [名称]   把当前会话导出为上下文包",
	"/ctx import [名称]   导入上下文包到当前会话",
	"/ctx name <标题>     给当前会话命名，便于在列表里定位",
	"/ctx show | close    打开或关闭上下文面板",
];

const SUBCOMMANDS = ["sessions", "all", "search", "export", "import", "name", "show", "close", "help"];

function isTui(ctx: ExtensionContext): boolean {
	return ctx.mode === "tui" && ctx.hasUI;
}

function samePath(a: string, b: string): boolean {
	const norm = (value: string) => value.replace(/[\\/]+/g, "/").replace(/\/+$/g, "").toLowerCase();
	return norm(a) === norm(b);
}

function currentSessionFile(ctx: ExtensionContext): string {
	try {
		return ctx.sessionManager.getSessionFile() ?? "";
	} catch {
		return "";
	}
}

function currentSessionId(ctx: ExtensionContext): string {
	try {
		return ctx.sessionManager.getSessionId();
	} catch {
		return "unknown";
	}
}

function currentSessionName(ctx: ExtensionContext): string | undefined {
	try {
		return ctx.sessionManager.getSessionName();
	} catch {
		return undefined;
	}
}

function readBranch(ctx: ExtensionContext): readonly unknown[] {
	try {
		const branch = ctx.sessionManager.getBranch();
		if (Array.isArray(branch)) return branch;
	} catch {
		// fall through
	}
	try {
		return ctx.sessionManager.getEntries();
	} catch {
		return [];
	}
}

function parseChoiceIndex(choice: string | undefined): number {
	if (!choice) return -1;
	const match = /^(\d+)\./.exec(choice.trim());
	if (!match) return -1;
	return Number(match[1]) - 1;
}

async function listProjectSessions(ctx: ExtensionContext): Promise<SessionSummaryLike[]> {
	const root = process.env[SESSIONS_ROOT_ENV]?.trim();
	if (root) {
		const all = await SessionManager.listAll(root);
		return all.filter((session) => samePath(session.cwd, ctx.cwd));
	}
	let dir: string | undefined;
	try {
		dir = ctx.sessionManager.getSessionDir() || undefined;
	} catch {
		dir = undefined;
	}
	return SessionManager.list(ctx.cwd, dir);
}

async function listAllSessions(): Promise<SessionSummaryLike[]> {
	const root = process.env[SESSIONS_ROOT_ENV]?.trim();
	if (root) return SessionManager.listAll(root);
	return SessionManager.listAll();
}

async function switchToSession(ctx: ExtensionCommandContext, session: SessionSummaryLike): Promise<void> {
	if (samePath(session.path, currentSessionFile(ctx))) {
		ctx.ui.notify("这已经是当前会话。", "info");
		return;
	}
	try {
		if (typeof ctx.waitForIdle === "function") await ctx.waitForIdle();
		const result = await ctx.switchSession(session.path);
		if (result?.cancelled) {
			ctx.ui.notify("已取消切换会话。", "info");
		}
	} catch (error) {
		ctx.ui.notify(`切换会话失败：${error instanceof Error ? error.message : String(error)}`, "error");
	}
}

function toExternalSession(
	session: SessionSummaryLike,
	options: { currentPath: string; sameProject: boolean; snippet?: string },
): ExternalSessionInfo {
	const info: ExternalSessionInfo = {
		path: session.path,
		project: projectLabel(session.cwd),
		title: sessionTitle(session),
		when: formatWhen(session.modified),
		messageCount: session.messageCount,
		current: Boolean(options.currentPath) && samePath(session.path, options.currentPath),
		sameProject: options.sameProject,
	};
	if (options.snippet) info.snippet = truncateText(options.snippet, 50);
	return info;
}

function countSessionMessages(entries: readonly unknown[]): number {
	let count = 0;
	for (const raw of entries) {
		if (!raw || typeof raw !== "object") continue;
		if ((raw as { type?: unknown }).type === "message") count++;
	}
	return count;
}

/** 汇总桌面小面板需要的上下文数据：当前会话、可切换的会话、上下文包与搜索结果 */
export async function buildExternalContext(
	ctx: ExtensionContext,
	options: { searchKeyword?: string } = {},
): Promise<ExternalContextState> {
	let projectSessions: SessionSummaryLike[] = [];
	let allSessions: SessionSummaryLike[] = [];
	try {
		projectSessions = await listProjectSessions(ctx);
	} catch {
		projectSessions = [];
	}
	try {
		allSessions = await listAllSessions();
	} catch {
		allSessions = [];
	}
	const currentPath = currentSessionFile(ctx);
	const branch = readBranch(ctx);
	const sessionName = currentSessionName(ctx)?.trim() ?? "";
	const title = sessionName || sessionTitle({ firstMessage: firstUserMessageText(branch) ?? "" });
	const messageCount = countSessionMessages(branch);
	const currentInfo: ExternalSessionInfo = {
		path: currentPath,
		project: projectLabel(ctx.cwd),
		title,
		when: formatWhen(new Date()),
		messageCount,
		current: true,
		sameProject: true,
	};
	const projectItems = projectSessions
		.filter((session) => !samePath(session.path, currentPath))
		.slice(0, 4)
		.map((session) => toExternalSession(session, { currentPath, sameProject: true }));
	const otherSeen = new Set<string>();
	const otherItems: ExternalSessionInfo[] = [];
	for (const session of allSessions) {
		if (samePath(session.cwd, ctx.cwd)) continue;
		if (otherSeen.has(session.path)) continue;
		otherSeen.add(session.path);
		otherItems.push(toExternalSession(session, { currentPath, sameProject: false }));
		if (otherItems.length >= 4) break;
	}
	const bundles: ExternalBundleInfo[] = listStoredBundles()
		.slice(0, 6)
		.map((bundle) => ({
			name: bundle.name,
			project: projectLabel(bundle.source.cwd),
			when: formatWhen(bundle.exportedAt),
			conversations: bundle.conversation.length,
			readFiles: bundle.readFiles.length,
		}));
	const state: ExternalContextState = {
		sessionId: currentSessionId(ctx),
		sessionName,
		sessionTitle: title,
		project: projectLabel(ctx.cwd),
		cwd: ctx.cwd,
		messageCount,
		sessions: [currentInfo, ...projectItems, ...otherItems],
		bundles,
	};
	const keyword = options.searchKeyword?.trim();
	if (keyword) {
		const searchable = [...allSessions];
		const seen = new Set(searchable.map((session) => session.path));
		for (const session of projectSessions) {
			if (!seen.has(session.path)) {
				searchable.push(session);
				seen.add(session.path);
			}
		}
		const matches = searchSessions(searchable, keyword).slice(0, 6);
		state.search = {
			keyword,
			results: matches.map((match) =>
				toExternalSession(match.session, {
					currentPath,
					sameProject: samePath(match.session.cwd, ctx.cwd),
					snippet: match.snippet,
				}),
			),
		};
	}
	return state;
}

export function registerContextCommands(
	pi: ExtensionAPI,
	deps: ContextCommandDeps,
): { hidePanel: (ctx: ExtensionContext) => void } {
	let panelVisible = false;

	function hidePanel(ctx: ExtensionContext): void {
		panelVisible = false;
		ctx.ui.setWidget(CONTEXT_PANEL_KEY, undefined);
	}

	async function renderOverview(ctx: ExtensionCommandContext): Promise<string[]> {
		const state = deps.state();
		let sessions: SessionSummaryLike[] = [];
		try {
			sessions = await listProjectSessions(ctx);
		} catch {
			sessions = [];
		}
		const bundles = listStoredBundles();
		const branch = readBranch(ctx);
		const name = currentSessionName(ctx)?.trim();
		const title = name || sessionTitle({ firstMessage: firstUserMessageText(branch) ?? "" });
		const id = currentSessionId(ctx);
		const lines: string[] = [
			`上下文管理（会话 ${id.slice(0, 8)} · ${title}）`,
			`  项目：${ctx.cwd}`,
			`  读取 ${state.readPaths.length} 个文件 · 写入 ${state.records.length} 个文件 · 已读变化 ${state.driftChanges} · 可回滚 ${state.rollbackSteps} 步`,
			"",
			`最近会话（本项目 ${sessions.length} 个）`,
		];
		const current = currentSessionFile(ctx);
		const recent = sessions.slice(0, 5);
		if (recent.length === 0) {
			lines.push("  （暂无）");
		} else {
			for (const session of recent) {
				const mark = samePath(session.path, current) ? "[当前] " : "";
				lines.push(`  ${mark}${sessionTitle(session)} · ${formatWhen(session.modified)} · ${session.messageCount} 条`);
			}
		}
		lines.push("", `上下文包（${bundles.length} 个）`);
		if (bundles.length === 0) {
			lines.push("  （暂无，用 /ctx export 导出当前会话）");
		} else {
			for (const bundle of bundles.slice(0, 5)) lines.push(`  · ${bundleSummaryLine(bundle)}`);
		}
		lines.push("", "命令：/ctx sessions · /ctx all · /ctx search <关键字> · /ctx export [名称] · /ctx import [名称] · /ctx name <标题>");
		return lines;
	}

	async function showPanel(ctx: ExtensionCommandContext): Promise<void> {
		const lines = await renderOverview(ctx);
		if (!isTui(ctx)) {
			ctx.ui.notify(lines.join("\n"), "info");
			return;
		}
		ctx.ui.setWidget(CONTEXT_PANEL_KEY, lines, { placement: "aboveEditor" });
		panelVisible = true;
	}

	async function pickSession(
		ctx: ExtensionCommandContext,
		sessions: readonly SessionSummaryLike[],
		title: string,
		options: { showProject: boolean; snippet?: (session: SessionSummaryLike) => string | undefined },
	): Promise<void> {
		const visible = sessions.slice(0, MAX_PICKER_ROWS);
		const current = currentSessionFile(ctx);
		const labels = visible.map((session, index) =>
			sessionOptionLabel(index, session, {
				current: samePath(session.path, current),
				showProject: options.showProject,
				snippet: options.snippet?.(session),
			}),
		);
		const suffix = sessions.length > visible.length ? `（共 ${sessions.length} 个，显示前 ${visible.length} 个）` : "";
		const choice = await ctx.ui.select(`${title}${suffix}`, labels);
		const index = parseChoiceIndex(choice);
		const picked = index >= 0 ? visible[index] : undefined;
		if (!picked) return;
		await switchToSession(ctx, picked);
	}

	async function sessionsFlow(ctx: ExtensionCommandContext): Promise<void> {
		if (!isTui(ctx)) {
			ctx.ui.notify("会话选择需要在交互式 TUI 中运行。", "warning");
			return;
		}
		const sessions = await listProjectSessions(ctx);
		if (sessions.length === 0) {
			ctx.ui.notify("没有找到本项目的会话。", "info");
			return;
		}
		const current = currentSessionFile(ctx);
		if (sessions.length === 1 && samePath(sessions[0].path, current)) {
			ctx.ui.notify("本项目只有当前这一个会话。", "info");
			return;
		}
		await pickSession(ctx, sessions, "选择要切换的会话（本项目）", { showProject: false });
	}

	async function allFlow(ctx: ExtensionCommandContext): Promise<void> {
		if (!isTui(ctx)) {
			ctx.ui.notify("会话选择需要在交互式 TUI 中运行。", "warning");
			return;
		}
		const sessions = await listAllSessions();
		if (sessions.length === 0) {
			ctx.ui.notify("没有找到任何会话。", "info");
			return;
		}
		await pickSession(ctx, sessions, "选择要切换的会话（全部项目）", { showProject: true });
	}

	async function switchPathFlow(ctx: ExtensionCommandContext, pathArg: string): Promise<void> {
		const path = pathArg.trim();
		if (!path) {
			ctx.ui.notify("缺少要切换的会话路径。", "warning");
			return;
		}
		if (!isTui(ctx)) {
			ctx.ui.notify("会话切换需要在交互式 TUI 中运行。", "warning");
			return;
		}
		const sessions = await listAllSessions();
		const target = sessions.find((session) => samePath(session.path, path));
		if (!target) {
			ctx.ui.notify("找不到要切换的会话，可能已经被删除或移动。", "warning");
			return;
		}
		await switchToSession(ctx, target);
	}

	async function searchFlow(ctx: ExtensionCommandContext, keywordArg: string): Promise<void> {
		let keyword = keywordArg.trim();
		if (!keyword) {
			if (!isTui(ctx)) {
				ctx.ui.notify("用法：/ctx search <关键字>", "warning");
				return;
			}
			const input = await ctx.ui.input("搜索会话", "输入关键字");
			if (input === undefined) return;
			keyword = input.trim();
			if (!keyword) return;
		}
		const sessions = await listAllSessions();
		const matches = searchSessions(sessions, keyword);
		if (matches.length === 0) {
			ctx.ui.notify(`没有找到包含“${keyword}”的会话。`, "info");
			return;
		}
		if (!isTui(ctx)) {
			ctx.ui.notify("搜索需要在交互式 TUI 中选择要切换的会话。", "warning");
			return;
		}
		const matchByPath = new Map(matches.map((match) => [match.session.path, match.snippet]));
		await pickSession(
			ctx,
			matches.map((match) => match.session),
			`选择匹配的会话（关键字：${keyword}）`,
			{ showProject: true, snippet: (session) => matchByPath.get(session.path) },
		);
	}

	async function exportFlow(ctx: ExtensionCommandContext, nameArg: string): Promise<void> {
		let name = nameArg.trim();
		if (!name) {
			const sessionName = currentSessionName(ctx)?.trim();
			const fallback = sessionName ? `${sessionName}-上下文` : `上下文-${formatStamp(new Date())}`;
			if (isTui(ctx)) {
				const input = await ctx.ui.input("导出上下文包", fallback);
				if (input === undefined) return;
				name = input.trim() || fallback;
			} else {
				name = fallback;
			}
		}
		const state = deps.state();
		const git = deps.gitInfo?.(ctx.cwd) ?? {};
		const bundle = buildBundle({
			name,
			cwd: ctx.cwd,
			sessionId: currentSessionId(ctx),
			sessionName: currentSessionName(ctx),
			gitBranch: git.branch,
			gitCommit: git.commit,
			entries: readBranch(ctx),
			readPaths: state.readPaths,
			writes: state.records,
			now: new Date(),
		});
		const existed = Boolean(findStoredBundle(bundle.name));
		const file = saveBundle(bundle);
		const action = existed ? "已更新" : "已导出";
		ctx.ui.notify(
			`${action}上下文包 ${bundle.name}（${bundle.conversation.length} 条对话、读取 ${bundle.readFiles.length} 个文件、写入 ${bundle.writes.length} 个文件）。文件：${file}`,
			"info",
		);
		deps.changed?.();
	}

	async function importFlow(ctx: ExtensionCommandContext, queryArg: string): Promise<void> {
		const bundles = listStoredBundles();
		if (bundles.length === 0) {
			ctx.ui.notify("还没有上下文包。先在需要导出的会话里用 /ctx export [名称] 导出。", "info");
			return;
		}
		let picked: ContextBundle | undefined;
		const query = queryArg.trim();
		if (query) {
			picked = findStoredBundle(query);
			if (!picked) {
				const available = bundles
					.slice(0, 8)
					.map((bundle) => bundle.name)
					.join("、");
				ctx.ui.notify(`没有找到上下文包“${query}”。可用：${available}`, "warning");
				return;
			}
		} else {
			if (!isTui(ctx)) {
				ctx.ui.notify("请在 /ctx import 后面写上上下文包名称。", "warning");
				return;
			}
			const labels = bundles.slice(0, MAX_PICKER_ROWS).map((bundle, index) => `${index + 1}. ${bundleSummaryLine(bundle)}`);
			const suffix = bundles.length > labels.length ? `（共 ${bundles.length} 个，显示前 ${labels.length} 个）` : "";
			const choice = await ctx.ui.select(`选择要导入的上下文包${suffix}`, labels);
			const index = parseChoiceIndex(choice);
			picked = index >= 0 ? bundles[index] : undefined;
			if (!picked) return;
		}
		pi.sendMessage(
			{
				customType: "consistency/handoff",
				content: renderBundleForImport(picked),
				display: true,
			},
			{ triggerTurn: false },
		);
		ctx.ui.notify(
			`已导入上下文包 ${picked.name}（${picked.conversation.length} 条对话、读取 ${picked.readFiles.length} 个文件）。下一轮对话起生效。`,
			"info",
		);
		deps.changed?.();
	}

	async function nameFlow(ctx: ExtensionCommandContext, titleArg: string): Promise<void> {
		let title = titleArg.trim();
		if (!title) {
			if (!isTui(ctx)) {
				ctx.ui.notify("用法：/ctx name <标题>", "warning");
				return;
			}
			const input = await ctx.ui.input("给当前会话命名", "例如：课程项目-需求分析");
			if (input === undefined) return;
			title = input.trim();
			if (!title) return;
		}
		pi.setSessionName(title);
		ctx.ui.notify(`已命名当前会话：${title}`, "info");
		deps.changed?.();
	}

	pi.registerCommand("ctx", {
		description: "上下文管理：定位会话、跨项目切换、导出与导入上下文包",
		getArgumentCompletions: (prefix: string) => {
			if (prefix.includes(" ")) return null;
			const items = SUBCOMMANDS.filter((sub) => sub.startsWith(prefix)).map((sub) => ({
				value: sub,
				label: sub,
			}));
			return items.length > 0 ? items : null;
		},
		handler: async (args, ctx) => {
			const text = args.trim();
			const match = /^(\S+)(?:\s+([\s\S]*))?$/.exec(text);
			const sub = (match?.[1] ?? "").toLowerCase();
			const rest = (match?.[2] ?? "").trim();
			try {
				if (!sub) {
					if (panelVisible && isTui(ctx)) {
						hidePanel(ctx);
						return;
					}
					await showPanel(ctx);
					return;
				}
				switch (sub) {
					case "show":
						await showPanel(ctx);
						return;
					case "close":
					case "hide":
						hidePanel(ctx);
						return;
					case "help":
						ctx.ui.notify(HELP_LINES.join("\n"), "info");
						return;
					case "sessions":
					case "open":
					case "list":
						await sessionsFlow(ctx);
						return;
					case "all":
						await allFlow(ctx);
						return;
					case "search":
					case "find":
						await searchFlow(ctx, rest);
						return;
					case "export":
					case "save":
						await exportFlow(ctx, rest);
						return;
					case "import":
					case "load":
						await importFlow(ctx, rest);
						return;
					case "name":
					case "rename":
						await nameFlow(ctx, rest);
						return;
					case "switch":
						await switchPathFlow(ctx, rest);
						return;
					default:
						ctx.ui.notify(`未知子命令：${sub}。\n\n${HELP_LINES.join("\n")}`, "warning");
						return;
				}
			} catch (error) {
				ctx.ui.notify(`上下文管理操作失败：${error instanceof Error ? error.message : String(error)}`, "error");
			}
		},
	});

	return { hidePanel };
}
