import { existsSync, unlinkSync, writeFileSync } from "node:fs";
import { execSync, spawn } from "node:child_process";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Key } from "@earendil-works/pi-tui";
import {
	absolutePath,
	classifyDrift,
	diffStat,
	fingerprintFile,
	normalizePath,
	readTextFile,
} from "./detect.ts";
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
	type Ledger,
} from "./ledger.ts";
import {
	renderConflictPrompt,
	renderNoUndo,
	renderPanel,
	renderRefreshResult,
	renderStatus,
	renderUndoResult,
} from "./panel.ts";
import { buildExternalState, bridgeEnabled, readNewCommand, writeExternalState } from "./bridge.ts";
import { formatStamp } from "./context.ts";
import { buildExternalContext, registerContextCommands, type ExternalContextState } from "./context-commands.ts";
import { buildRefreshMessage, pickDriftTargets } from "./refresh.ts";
import { PANEL_KEY, READ_ENTRY_TYPE, STATUS_KEY, type DriftItem, type ReadFingerprint } from "./types.ts";

interface PendingWrite {
	path: string;
	before: string | null | undefined;
}

/** 从会话条目中读回本扩展写入的读指纹 */
function loadReadFingerprints(ctx: ExtensionContext): ReadFingerprint[] {
	let entries: ReturnType<ExtensionContext["sessionManager"]["getEntries"]>;
	try {
		entries = ctx.sessionManager.getEntries();
	} catch {
		return [];
	}
	const result: ReadFingerprint[] = [];
	for (const entry of entries as Array<{ type?: string; customType?: string; data?: unknown }>) {
		if (entry.type !== "custom" || entry.customType !== READ_ENTRY_TYPE) continue;
		const data = entry.data as ReadFingerprint | undefined;
		if (!data || typeof data.path !== "string" || typeof data.hash !== "string") continue;
		result.push(data);
	}
	return result;
}

function readBaseline(cwd: string): string {
	try {
		return execSync("git rev-parse --short HEAD", { cwd, stdio: ["ignore", "pipe", "ignore"] })
			.toString()
			.trim();
	} catch {
		return "unknown";
	}
}

function readGitBranch(cwd: string): string | undefined {
	try {
		return (
			execSync("git rev-parse --abbrev-ref HEAD", { cwd, stdio: ["ignore", "pipe", "ignore"] })
				.toString()
				.trim() || undefined
		);
	} catch {
		return undefined;
	}
}

export default function (pi: ExtensionAPI) {
	const ledger: Ledger = createLedger();
	const pending = new Map<string, PendingWrite>();
	let baseline = "unknown";
	let panelVisible = false;
	/** 刚发过重读请求时置位：下一轮 before_agent_start 不再重复注入提醒 */
	let suppressAutoReminder = false;
	// 外部桌面面板（bridge.ts）：只有设置了 PI_CONSISTENCY_BRIDGE=1 才启用，测试默认关闭
	let lastMessage = "";
	let currentCtx: ExtensionContext | undefined;
	// 用启动时刻作为起点：面板在 Pi 启动前留下的旧命令（seq 更小）不会被执行
	let lastBridgeSeq = Date.now();
	let panelLaunched = false;
	let externalContext: ExternalContextState | undefined;
	let searchKeyword = "";
	let contextRefreshTimer: ReturnType<typeof setTimeout> | undefined;
	let bridgeClosed = false;
	const bridgeTimer = setInterval(async () => {
		if (bridgeClosed) return;
		if (!bridgeEnabled()) return;
		if (!currentCtx) return;
		const command = readNewCommand(lastBridgeSeq);
		if (!command) return;
		lastBridgeSeq = command.seq;
		const ctx = currentCtx;
		const payload = command.payload ?? {};
		if (command.command === "undo") {
			await undoLast(ctx);
			return;
		}
		if (command.command === "refresh") {
			await refreshNow(ctx);
			return;
		}
		if (command.command === "toggle") {
			runDetection(ctx);
			syncPanel(ctx, !panelVisible);
			return;
		}
		if (command.command === "search") {
			searchKeyword = sanitizeCommandArg(payload.keyword);
			await refreshExternalContext();
			return;
		}
		if (command.command === "switch-session") {
			const path = sanitizeCommandArg(payload.path, 1024);
			if (path) dispatchContextCommand(`/ctx switch ${path}`);
			return;
		}
		if (command.command === "rename") {
			const name = sanitizeCommandArg(payload.name);
			if (name) dispatchContextCommand(`/ctx name ${name}`);
			return;
		}
		if (command.command === "export") {
			const name = sanitizeCommandArg(payload.name) || defaultBundleName(ctx);
			dispatchContextCommand(`/ctx export ${name}`);
			return;
		}
		if (command.command === "import") {
			const name = sanitizeCommandArg(payload.name);
			if (name) dispatchContextCommand(`/ctx import ${name}`);
			return;
		}
	}, 400);
	bridgeTimer.unref();

	pi.on("session_shutdown", async () => {
		bridgeClosed = true;
		clearInterval(bridgeTimer);
		if (contextRefreshTimer) clearTimeout(contextRefreshTimer);
	});

	pi.on("agent_end", async (_event, ctx) => {
		currentCtx = ctx;
		scheduleContextRefresh(150);
	});

	const contextCommands = registerContextCommands(pi, {
		state: () => {
			const summary = summarize(ledger);
			return {
				readPaths: [...ledger.reads.keys()],
				records: aggregateWrites(ledger),
				driftChanges: summary.staleReads,
				rollbackSteps: summary.undoable,
			};
		},
		gitInfo: (cwd) => ({
			branch: readGitBranch(cwd),
			commit: baseline === "unknown" ? undefined : baseline,
		}),
		changed: () => scheduleContextRefresh(150),
	});

	/** 在真实 Pi 的 TUI 里第一次进入会话时自动拉起右侧小面板（测试与 -p 模式不启动） */
	function autoLaunchPanel(ctx: ExtensionContext): void {
		if (panelLaunched) return;
		if (process.env.PI_CONSISTENCY_AUTOPANEL === "0") return;
		if (process.env.NODE_TEST_CONTEXT) return;
		const entry = process.argv[1] ?? "";
		if (!entry.includes("coding-agent")) return;
		if (ctx.mode !== "tui" || !ctx.hasUI) return;
		const launcher = join(ctx.cwd, "tools", "consistency-panel.ps1");
		if (!existsSync(launcher)) return;
		panelLaunched = true;
		process.env.PI_CONSISTENCY_BRIDGE = "1";
		try {
			const child = spawn(
				"powershell.exe",
				["-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", launcher],
				{ stdio: "ignore" },
			);
			child.unref();
		} catch {
			// 自动面板失败不影响扩展本身
		}
	}

	function sanitizeCommandArg(value: unknown, max = 200): string {
		if (typeof value !== "string") return "";
		return value.replace(/[\r\n]+/g, " ").trim().slice(0, max);
	}

	function defaultBundleName(ctx: ExtensionContext): string {
		let name = "";
		try {
			name = ctx.sessionManager.getSessionName()?.trim() ?? "";
		} catch {
			name = "";
		}
		return name ? `${name}-上下文` : `上下文-${formatStamp(new Date())}`;
	}

	function dispatchContextCommand(commandText: string): void {
		try {
			pi.sendUserMessage(commandText, { expandPromptTemplates: true });
		} catch {
			// 命令失败时由扩展命令自己的错误提示体现
		}
		scheduleContextRefresh(300);
	}

	function scheduleContextRefresh(delay = 150): void {
		if (!bridgeEnabled()) return;
		if (contextRefreshTimer) clearTimeout(contextRefreshTimer);
		contextRefreshTimer = setTimeout(() => {
			contextRefreshTimer = undefined;
			void refreshExternalContext();
		}, delay);
		contextRefreshTimer.unref?.();
	}

	async function refreshExternalContext(): Promise<void> {
		if (bridgeClosed || !bridgeEnabled() || !currentCtx) return;
		const ctx = currentCtx;
		try {
			const snapshot = await buildExternalContext(ctx, { searchKeyword });
			if (currentCtx !== ctx) return;
			externalContext = snapshot;
			publishState();
		} catch {
			// 上下文信息汇总失败不影响一致性面板
		}
	}

	function publishState(): void {
		if (!bridgeEnabled()) return;
		writeExternalState(buildExternalState(ledger, lastMessage, externalContext));
	}

	function note(ctx: ExtensionContext, message: string, level: "info" | "warning" | "error" = "info"): void {
		lastMessage = message;
		ctx.ui.notify(message, level);
		publishState();
	}

	function refreshStatus(ctx: ExtensionContext): void {
		currentCtx = ctx;
		ctx.ui.setStatus(STATUS_KEY, renderStatus(summarize(ledger)));
		publishState();
	}

	function syncPanel(ctx: ExtensionContext, show: boolean): void {
		panelVisible = show;
		if (!show) {
			ctx.ui.setWidget(PANEL_KEY, undefined);
			return;
		}
		ctx.ui.setWidget(
			PANEL_KEY,
			renderPanel({
				drift: ledger.drift,
				reads: ledger.reads.size,
				records: aggregateWrites(ledger),
				baseline,
			}),
			{ placement: "aboveEditor" },
		);
	}

	function runDetection(ctx: ExtensionContext, options: { notify?: boolean } = {}): DriftItem[] {
		// 本会话自己写过的文件不参与"已读变化"提示：那是我们自己的改动，
		// 已经在"本会话写入"分区里体现，两边重复会让状态行数字失去意义。
		// 外部删除仍然保留提示。
		const written = new Set(aggregateWrites(ledger).map((record) => record.path));
		const drift = classifyDrift([...ledger.reads.values()], ctx.cwd).filter(
			(item) => !(written.has(item.path) && item.kind === "read-changed"),
		);
		setDrift(ledger, drift);
		refreshStatus(ctx);
		const changed = drift.filter((item) => item.kind !== "read-unchanged");
		if (changed.length > 0) {
			syncPanel(ctx, true);
			if (options.notify !== false) {
				note(ctx, `已读文件中有 ${changed.length} 个在磁盘上发生变化，输入 /sync 查看详情。`, "warning");
			}
		}
		return drift;
	}

	/** 把重读请求交给模型；`/refresh`、F5 与恢复会话时的确认框共用 */
	function sendRefresh(ctx: ExtensionContext, targets: readonly DriftItem[]): void {
		suppressAutoReminder = true;
		pi.sendUserMessage(
			buildRefreshMessage(targets),
			ctx.isIdle() ? undefined : { deliverAs: "followUp" },
		);
		note(ctx, renderRefreshResult(targets.map((item) => item.path)), "info");
	}

	/** 恢复会话后检测一次；有变化且处于 TUI 时用确认框让用户一键决定是否重读 */
	async function detectAfterRestore(ctx: ExtensionContext): Promise<void> {
		const drift = runDetection(ctx);
		const targets = pickDriftTargets(drift);
		if (targets.length === 0) return;
		if (ctx.mode !== "tui" || !ctx.hasUI) return;
		const confirmed = await ctx.ui.confirm(
			"已读文件发生变化",
			`有 ${targets.length} 个已读文件在磁盘上发生了变化，是否让模型重新读取？`,
		);
		if (confirmed) sendRefresh(ctx, targets);
	}

	/** 手动重读入口：`/refresh` 与 F5 共用 */
	async function refreshNow(ctx: ExtensionContext): Promise<void> {
		if (ctx.mode !== "tui") {
			const message = "当前模式不支持 /refresh，请在交互式 TUI 中运行。";
			note(ctx, message, "warning");
			if (ctx.mode === "print" || ctx.mode === "json") console.error(message);
			return;
		}
		runDetection(ctx);
		const targets = pickDriftTargets(ledger.drift);
		if (targets.length === 0) {
			note(ctx, "没有需要重新读取的变化文件。", "info");
			return;
		}
		sendRefresh(ctx, targets);
	}

	// ---- 读指纹 ----
	pi.on("tool_result", async (event, ctx) => {
		if (event.toolName !== "read") return;
		const input = event.input as { path?: unknown };
		if (typeof input.path !== "string") return;
		if (event.isError) return;
		const abs = absolutePath(ctx.cwd, input.path);
		const fingerprint = fingerprintFile(abs);
		if (!fingerprint) return;
		const record: ReadFingerprint = {
			path: normalizePath(ctx.cwd, input.path),
			hash: fingerprint.hash,
			size: fingerprint.size,
			at: Date.now(),
			toolCallId: event.toolCallId,
		};
		recordRead(ledger, record);
		try {
			pi.appendEntry(READ_ENTRY_TYPE, record);
		} catch {
			// 会话写入失败时只影响跨会话检测，不影响当前会话
		}
		// 重新读完文件后，该文件"已读变化"的旧结论立刻作废；否则状态行会一直停在
		// 旧的已读变化数，直到用户手动 /sync（见 PR #5 评审意见）。
		const stale = ledger.drift.some((item) => item.path === record.path && item.kind !== "read-unchanged");
		if (stale) {
			runDetection(ctx);
		} else {
			refreshStatus(ctx);
			if (panelVisible) syncPanel(ctx, true);
		}
	});

	// ---- 写入前保存快照 ----
	pi.on("tool_call", async (event, ctx) => {
		if (event.toolName !== "write" && event.toolName !== "edit") return;
		const input = event.input as { path?: unknown };
		if (typeof input.path !== "string") return;
		const abs = absolutePath(ctx.cwd, input.path);
		pending.set(event.toolCallId, { path: input.path, before: readTextFile(abs) });
	});

	// ---- 写入后更新记录与状态行 ----
	pi.on("tool_result", async (event, ctx) => {
		if (event.toolName !== "write" && event.toolName !== "edit") return;
		const input = event.input as { path?: unknown; edits?: unknown };
		if (typeof input.path !== "string") return;
		const waiting = pending.get(event.toolCallId);
		pending.delete(event.toolCallId);
		const abs = absolutePath(ctx.cwd, input.path);
		const before = waiting && waiting.before !== undefined ? waiting.before : null;
		const after = event.isError ? (before ?? null) : (readTextFile(abs) ?? null);
		const stat = event.isError ? { added: 0, removed: 0 } : diffStat(before, after);
		const replacements =
			event.toolName === "edit" && Array.isArray(input.edits) ? input.edits.length : 0;

		const factId = addWrite(ledger, {
			path: normalizePath(ctx.cwd, input.path),
			tool: event.toolName,
			replacements,
			isError: event.isError,
			added: stat.added,
			removed: stat.removed,
			at: Date.now(),
		});
		if (!event.isError) {
			pushSnapshot(ledger, {
				path: normalizePath(ctx.cwd, input.path),
				before: before ?? null,
				after: after ?? null,
				at: Date.now(),
				factId,
			});
		}
		refreshStatus(ctx);
		if (panelVisible) syncPanel(ctx, true);
	});

	// ---- 会话边界 ----
	pi.on("session_start", async (event, ctx) => {
		baseline = readBaseline(ctx.cwd);
		autoLaunchPanel(ctx);
		contextCommands.hidePanel(ctx);
		scheduleContextRefresh(200);
		if (event.reason === "reload") {
			// /reload 是同进程重载同一会话：写入记录与快照还在内存里，必须保留，
			// 只重新比对一次磁盘（需求文档 4.5 节）。
			refreshStatus(ctx);
			runDetection(ctx);
			if (panelVisible) syncPanel(ctx, true);
			return;
		}
		if (event.reason === "new") {
			resetSession(ledger);
			pending.clear();
			syncPanel(ctx, false);
			refreshStatus(ctx);
			return;
		}
		resetSession(ledger);
		pending.clear();
		for (const record of loadReadFingerprints(ctx)) recordRead(ledger, record);
		refreshStatus(ctx);
		// -c 恢复会话时 coding-agent 传给扩展的 reason 是 "startup"（需求文档 4.5 节），
		// 所以不能只按 reason 判断：只要从会话条目里恢复出了读指纹，就说明这是恢复出来的历史，
		// 立刻做一次变化检测并要求提示，否则用户要手动 /sync 才看得到变化。
		if (ledger.reads.size > 0) {
			await detectAfterRestore(ctx);
		}
	});

	// ---- 每轮对话前自动检查：有变化就把重读提醒交给模型，用户不必记命令 ----
	pi.on("before_agent_start", async (_event, ctx) => {
		const drift = runDetection(ctx, { notify: false });
		const targets = pickDriftTargets(drift);
		if (targets.length === 0) return;
		// 刚由 /refresh、F5 或确认框发出的重读请求已经在会话里，这一轮不再重复注入
		if (suppressAutoReminder) {
			suppressAutoReminder = false;
			return;
		}
		return {
			message: {
				customType: "consistency/drift",
				content: buildRefreshMessage(targets),
				display: true,
			},
		};
	});

	// ---- /sync ----
	pi.registerCommand("sync", {
		description: "显示会话一致性面板：已读文件的变化与本会话写入记录",
		handler: async (_args, ctx) => {
			if (!ctx.hasUI) {
				note(ctx, renderStatus(summarize(ledger)), "info");
				return;
			}
			if (panelVisible) {
				syncPanel(ctx, false);
				return;
			}
			runDetection(ctx);
			syncPanel(ctx, true);
		},
	});

	// ---- /refresh ----
	pi.registerCommand("refresh", {
		description: "让模型重新读取磁盘上已经变化的已读文件",
		handler: async (_args, ctx) => {
			await refreshNow(ctx);
		},
	});

	pi.registerShortcut(Key.f5, {
		description: "让模型重新读取已变化的已读文件",
		handler: async (ctx) => {
			await refreshNow(ctx);
		},
	});

	// ---- /undo ----
	async function undoLast(ctx: ExtensionContext): Promise<void> {
		const candidate = peekLastWrite(ledger);
		if (!candidate) {
			note(ctx, renderNoUndo(), "info");
			return;
		}
		const { snapshot, fact } = candidate;
		const abs = absolutePath(ctx.cwd, snapshot.path);
		const current = readTextFile(abs);
		const conflict = snapshot.after !== null && current !== snapshot.after;
		if (conflict) {
			const confirmed = await ctx.ui.confirm("回滚确认", renderConflictPrompt(snapshot.path));
			if (!confirmed) {
				cancelUndo(ledger, snapshot, fact);
				note(ctx, "已取消回滚。", "info");
				return;
			}
		}

		if (snapshot.before === null) {
			if (existsSync(abs)) unlinkSync(abs);
		} else {
			writeFileSync(abs, snapshot.before, "utf8");
		}
		commitUndo(ledger, snapshot);
		// 回滚后该文件的内容已经是我们写回的版本：更新读指纹，
		// 否则下一次检测会把"我们自己造成的过期"再报一次。
		const restored = fingerprintFile(abs);
		if (restored) {
			const refreshed: ReadFingerprint = {
				path: snapshot.path,
				hash: restored.hash,
				size: restored.size,
				at: Date.now(),
				toolCallId: "undo",
			};
			recordRead(ledger, refreshed);
			try {
				pi.appendEntry(READ_ENTRY_TYPE, refreshed);
			} catch {
				// 忽略：只影响跨会话检测
			}
		} else {
			ledger.reads.delete(snapshot.path);
		}
		const added = fact?.added ?? 0;
		const removed = fact?.removed ?? 0;
		note(ctx, renderUndoResult(snapshot.path, added, removed, ledger.snapshots.length), "info");
		runDetection(ctx);
		refreshStatus(ctx);
		if (panelVisible) syncPanel(ctx, true);
	}

	pi.registerCommand("undo", {
		description: "回滚本会话最近一次 write/edit 写入",
		handler: async (_args, ctx) => {
			await undoLast(ctx);
		},
	});

	pi.registerShortcut(Key.ctrl("u"), {
		description: "回滚最近一次写入",
		handler: async (ctx) => {
			await undoLast(ctx);
		},
	});

}
