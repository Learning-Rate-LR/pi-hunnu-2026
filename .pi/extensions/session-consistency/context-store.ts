/**
 * 上下文包的本地存储：每个上下文包一个 JSON 文件，默认放在
 * ~/.pi/agent/context-bundles/ 下，可跨项目、跨会话导入。
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
	CONTEXT_BUNDLE_VERSION,
	bundleSlug,
	type ContextBundle,
	type ContextBundleWrite,
	type ContextConversationTurn,
} from "./context.ts";

export const BUNDLE_DIR_ENV = "PI_CONTEXT_BUNDLE_DIR";

export function defaultBundleDir(): string {
	const fromEnv = process.env[BUNDLE_DIR_ENV]?.trim();
	if (fromEnv) return fromEnv;
	return join(homedir(), ".pi", "agent", "context-bundles");
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

function stringArray(value: unknown): string[] {
	if (!Array.isArray(value)) return [];
	return value.filter((item): item is string => typeof item === "string");
}

/** 解析并校验一个上下文包文件；格式不对返回 undefined */
export function parseStoredBundle(text: string): ContextBundle | undefined {
	let raw: unknown;
	try {
		raw = JSON.parse(text);
	} catch {
		return undefined;
	}
	if (!isRecord(raw) || raw.version !== CONTEXT_BUNDLE_VERSION) return undefined;
	if (typeof raw.name !== "string" || !raw.name.trim()) return undefined;
	if (!isRecord(raw.source)) return undefined;
	if (typeof raw.source.cwd !== "string" || typeof raw.source.sessionId !== "string") return undefined;
	if (!Array.isArray(raw.conversation)) return undefined;

	const conversation: ContextConversationTurn[] = [];
	for (const item of raw.conversation) {
		if (!isRecord(item)) continue;
		if (item.role !== "user" && item.role !== "assistant") continue;
		if (typeof item.text !== "string") continue;
		const turn: ContextConversationTurn = { role: item.role, text: item.text };
		if (Array.isArray(item.tools)) {
			const tools = item.tools.filter((tool): tool is string => typeof tool === "string");
			if (tools.length > 0) turn.tools = tools;
		}
		if (typeof item.at === "string") turn.at = item.at;
		conversation.push(turn);
	}

	const writes: ContextBundleWrite[] = [];
	if (Array.isArray(raw.writes)) {
		for (const item of raw.writes) {
			if (!isRecord(item)) continue;
			if (typeof item.path !== "string" || typeof item.tool !== "string") continue;
			writes.push({
				path: item.path,
				tool: item.tool,
				calls: typeof item.calls === "number" ? item.calls : 0,
				added: typeof item.added === "number" ? item.added : 0,
				removed: typeof item.removed === "number" ? item.removed : 0,
			});
		}
	}

	const source: ContextBundle["source"] = {
		cwd: raw.source.cwd,
		sessionId: raw.source.sessionId,
	};
	if (typeof raw.source.sessionName === "string" && raw.source.sessionName.trim()) {
		source.sessionName = raw.source.sessionName;
	}
	if (typeof raw.source.gitBranch === "string" && raw.source.gitBranch) source.gitBranch = raw.source.gitBranch;
	if (typeof raw.source.gitCommit === "string" && raw.source.gitCommit) source.gitCommit = raw.source.gitCommit;

	const bundle: ContextBundle = {
		version: CONTEXT_BUNDLE_VERSION,
		name: raw.name,
		exportedAt: typeof raw.exportedAt === "string" ? raw.exportedAt : "",
		source,
		conversation,
		readFiles: stringArray(raw.readFiles),
		writes,
	};
	if (typeof raw.compactionSummary === "string" && raw.compactionSummary) bundle.compactionSummary = raw.compactionSummary;
	if (typeof raw.note === "string" && raw.note) bundle.note = raw.note;
	return bundle;
}

export function bundleFilePath(name: string, dir = defaultBundleDir()): string {
	return join(dir, `${bundleSlug(name)}.json`);
}

export function saveBundle(bundle: ContextBundle, dir = defaultBundleDir()): string {
	mkdirSync(dir, { recursive: true });
	const file = bundleFilePath(bundle.name, dir);
	writeFileSync(file, `${JSON.stringify(bundle, null, 2)}\n`, "utf8");
	return file;
}

export function listStoredBundles(dir = defaultBundleDir()): ContextBundle[] {
	if (!existsSync(dir)) return [];
	const bundles: ContextBundle[] = [];
	let files: string[];
	try {
		files = readdirSync(dir).filter((file) => file.toLowerCase().endsWith(".json"));
	} catch {
		return [];
	}
	for (const file of files) {
		try {
			const parsed = parseStoredBundle(readFileSync(join(dir, file), "utf8"));
			if (parsed) bundles.push(parsed);
		} catch {
			// 单个损坏文件不影响其它上下文包
		}
	}
	bundles.sort((a, b) => {
		const at = Date.parse(b.exportedAt);
		const bt = Date.parse(a.exportedAt);
		const diff = (Number.isNaN(at) ? 0 : at) - (Number.isNaN(bt) ? 0 : bt);
		return diff !== 0 ? diff : a.name.localeCompare(b.name);
	});
	return bundles;
}

export function findStoredBundle(query: string, dir = defaultBundleDir()): ContextBundle | undefined {
	const target = query.trim().toLowerCase();
	if (!target) return undefined;
	const bundles = listStoredBundles(dir);
	const byName = bundles.find((bundle) => bundle.name.toLowerCase() === target);
	if (byName) return byName;
	return bundles.find((bundle) => bundleSlug(bundle.name) === target);
}
