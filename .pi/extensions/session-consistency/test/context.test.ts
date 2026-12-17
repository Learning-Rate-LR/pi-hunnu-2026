import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { createCtx, createHarness, readEntry } from "./harness.ts";
import {
	CONTEXT_PANEL_KEY,
	buildBundle,
	bundleSlug,
	extractConversation,
	firstUserMessageText,
	projectLabel,
	renderBundleForImport,
	searchSessions,
	sessionOptionLabel,
	sessionTitle,
	type SessionSummaryLike,
} from "../context.ts";
import { BUNDLE_DIR_ENV, findStoredBundle, listStoredBundles, parseStoredBundle, saveBundle } from "../context-store.ts";
import { SESSIONS_ROOT_ENV, buildExternalContext } from "../context-commands.ts";

test("会话标题、选项标签与搜索：名称优先，搜索消息内容并生成片段", () => {
	const when = new Date("2026-12-17T08:30:00.000Z");
	const sessions: SessionSummaryLike[] = [
		{
			path: "a",
			id: "a",
			cwd: "D:\\proj\\alpha",
			name: "课程项目",
			modified: when,
			messageCount: 12,
			firstMessage: "读取 handoff",
			allMessagesText: "读取 handoff.txt 并解释启动命令 这里是内容",
		},
		{
			path: "b",
			id: "b",
			cwd: "D:\\proj\\beta",
			modified: when,
			messageCount: 3,
			firstMessage: "修复登录问题",
			allMessagesText: "聊聊登录",
		},
	];

	assert.equal(sessionTitle({ firstMessage: "   " }), "空会话");
	assert.equal(sessionTitle({ firstMessage: "(no messages)" }), "空会话");
	assert.equal(sessionTitle({ name: "  ", firstMessage: "读取 handoff.txt" }), "读取 handoff.txt");
	assert.equal(projectLabel("D:\\proj\\alpha"), "alpha");

	const matches = searchSessions(sessions, "启动命令");
	assert.equal(matches.length, 1);
	assert.equal(matches[0].session.id, "a");
	assert.equal(matches[0].matchedIn, "message");
	assert.match(matches[0].snippet, /启动命令/);
	assert.equal(searchSessions(sessions, "修复登录").length, 1);
	assert.equal(searchSessions(sessions, "修复登录")[0].matchedIn, "title");
	assert.equal(searchSessions(sessions, "不存在").length, 0);

	const label = sessionOptionLabel(0, sessions[0], { current: true, showProject: true });
	assert.match(label, /^1\. \[当前\] \[alpha\] 课程项目 · \d{2}-\d{2} \d{2}:\d{2} · 12 条$/);
	const snippetLabel = sessionOptionLabel(1, sessions[0], { showProject: true, snippet: matches[0].snippet });
	assert.match(snippetLabel, /\[alpha\] 课程项目/);
	assert.match(snippetLabel, /匹配：.*启动命令/);
});

test("对话提取与上下文包：只保留用户/助手文本与工具摘要，渲染交接文案", () => {
	const entries = [
		{
			type: "message",
			timestamp: "2026-12-17T08:00:00.000Z",
			message: { role: "user", content: "先把 config 改成 6 行" },
		},
		{
			type: "message",
			timestamp: "2026-12-17T08:00:05.000Z",
			message: {
				role: "assistant",
				content: [
					{ type: "thinking", thinking: "思考过程" },
					{ type: "text", text: "好的，已经写入。" },
					{ type: "toolCall", id: "t1", name: "write", arguments: { path: "config.txt" } },
				],
			},
		},
		{
			type: "message",
			timestamp: "2026-12-17T08:00:06.000Z",
			message: { role: "toolResult", toolCallId: "t1", toolName: "write", content: "ok" },
		},
		{ type: "compaction", summary: "之前聊了项目初始化" },
	];

	const extracted = extractConversation(entries);
	assert.equal(extracted.turns.length, 2);
	assert.equal(extracted.turns[0].role, "user");
	assert.equal(extracted.turns[0].text, "先把 config 改成 6 行");
	assert.equal(extracted.turns[1].text, "好的，已经写入。");
	assert.deepEqual(extracted.turns[1].tools, ["write config.txt"]);
	assert.equal(extracted.compactionSummary, "之前聊了项目初始化");
	assert.equal(firstUserMessageText(entries), "先把 config 改成 6 行");

	const bundle = buildBundle({
		name: "课程交接",
		cwd: "D:\\proj\\alpha",
		sessionId: "abcdef12-3456",
		sessionName: "课程项目",
		gitBranch: "main",
		gitCommit: "bd5e38db1",
		entries,
		readPaths: ["b.txt", "a.txt", "a.txt"],
		writes: [
			{
				path: "config.txt",
				tool: "write",
				calls: 1,
				replacements: 0,
				failures: 0,
				added: 3,
				removed: 2,
				lastAt: 1,
			},
		],
		now: new Date("2026-12-17T08:30:00.000Z"),
	});

	assert.equal(bundle.version, 1);
	assert.deepEqual(bundle.readFiles, ["a.txt", "b.txt"]);
	assert.equal(bundle.writes[0].calls, 1);
	assert.equal(bundle.writes[0].added, 3);
	assert.equal(bundle.writes[0].removed, 2);

	const rendered = renderBundleForImport(bundle);
	assert.match(rendered, /上下文交接（课程交接）/);
	assert.match(rendered, /来源项目：D:\\proj\\alpha/);
	assert.match(rendered, /来源 Git：main @ bd5e38db1/);
	assert.match(rendered, /助手：好的，已经写入。/);
	assert.match(rendered, /工具：write config\.txt/);
	assert.match(rendered, /之前聊了项目初始化/);
	assert.match(rendered, /config\.txt write 1 次 \+3 −2/);
	assert.match(rendered, /- a\.txt/);
	assert.equal(bundleSlug("课程交接 / v1"), "课程交接-v1");
	assert.equal(bundleSlug("   "), "context");
});

test("上下文包存储：保存、列出、按名称或 slug 查找，忽略损坏文件", () => {
	const dir = mkdtempSync(join(tmpdir(), "consistency-bundle-"));
	try {
		const bundle = buildBundle({
			name: "课程交接",
			cwd: "D:\\proj\\alpha",
			sessionId: "abc",
			entries: [],
			readPaths: ["a.txt"],
			writes: [],
		});
		const file = saveBundle(bundle, dir);
		assert.ok(existsSync(file));
		assert.match(file, /课程交接\.json$/);
		writeFileSync(join(dir, "broken.json"), "{not json", "utf8");
		writeFileSync(join(dir, "other.txt"), "ignore", "utf8");

		const listed = listStoredBundles(dir);
		assert.equal(listed.length, 1);
		assert.equal(listed[0].name, "课程交接");
		assert.equal(findStoredBundle("课程交接", dir)?.name, "课程交接");
		assert.equal(findStoredBundle("课程交接".toLowerCase(), dir)?.name, "课程交接");
		assert.equal(findStoredBundle("不存在", dir), undefined);
		assert.equal(parseStoredBundle("{}"), undefined);
		assert.equal(parseStoredBundle("not json"), undefined);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("/ctx name 与 /ctx help：命名当前会话并输出用法", async () => {
	const dir = mkdtempSync(join(tmpdir(), "consistency-ctx-name-"));
	try {
		const harness = createHarness();
		const { ctx, notes } = createCtx(dir, [], { value: false });
		await harness.emit("session_start", { type: "session_start", reason: "startup" }, ctx);
		const command = harness.commands.get("ctx");
		assert.ok(command);

		await command("name 课程项目-上下文", ctx);
		assert.deepEqual(harness.sessionNames, ["课程项目-上下文"]);
		assert.ok(notes.some((note) => note.includes("已命名当前会话：课程项目-上下文")));

		await command("help", ctx);
		assert.ok(notes.some((note) => note.includes("/ctx sessions")));
		assert.ok(notes.some((note) => note.includes("/ctx export")));

		await command("unknown-sub", ctx);
		assert.ok(notes.some((note) => note.includes("未知子命令：unknown-sub")));
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("/ctx export 与 /ctx import：导出当前会话并在另一个项目导入", async () => {
	const dir = mkdtempSync(join(tmpdir(), "consistency-ctx-bundle-"));
	const bundleDir = join(dir, "bundles");
	const previousBundleDir = process.env[BUNDLE_DIR_ENV];
	process.env[BUNDLE_DIR_ENV] = bundleDir;
	try {
		const projectA = join(dir, "alpha");
		const projectB = join(dir, "beta");
		mkdirSync(projectA, { recursive: true });
		mkdirSync(projectB, { recursive: true });

		const now = new Date().toISOString();
		const entries = [
			readEntry("handoff.txt", "hash", 10, Date.now()),
			{
				type: "message",
				id: "m1",
				parentId: null,
				timestamp: now,
				message: { role: "user", content: "整理课程项目的需求文档并导出上下文" },
			},
			{
				type: "message",
				id: "m2",
				parentId: "m1",
				timestamp: now,
				message: {
					role: "assistant",
					content: [{ type: "text", text: "已经整理完成，关键结论是保留回滚与重读。" }],
				},
			},
		];

		const harnessA = createHarness();
		const a = createCtx(projectA, entries, { value: false }, {
			sessionId: "11111111-aaaa",
			sessionFile: join(projectA, "session-a.jsonl"),
			sessionName: "课程项目",
		});
		await harnessA.emit("session_start", { type: "session_start", reason: "startup" }, a.ctx);
		const commandA = harnessA.commands.get("ctx");
		assert.ok(commandA);
		await commandA("export 课程交接", a.ctx);
		assert.ok(a.notes.some((note) => note.includes("已导出上下文包 课程交接")));
		assert.ok(a.notes.some((note) => note.includes("2 条对话")));

		const stored = listStoredBundles(bundleDir);
		assert.equal(stored.length, 1);
		assert.equal(stored[0].name, "课程交接");
		assert.equal(stored[0].source.sessionName, "课程项目");
		assert.deepEqual(stored[0].readFiles, ["handoff.txt"]);
		assert.equal(stored[0].conversation.length, 2);
		assert.match(renderBundleForImport(stored[0]), /整理课程项目的需求文档/);

		const harnessB = createHarness();
		const b = createCtx(projectB, [], { value: false }, {
			sessionId: "22222222-bbbb",
			sessionFile: join(projectB, "session-b.jsonl"),
			select: (_title, options) => options[0],
		});
		await harnessB.emit("session_start", { type: "session_start", reason: "startup" }, b.ctx);
		const commandB = harnessB.commands.get("ctx");
		assert.ok(commandB);

		await commandB("import", b.ctx);
		assert.equal(b.selectCalls.length, 1);
		assert.match(b.selectCalls[0].options[0], /课程交接 · 来自 alpha/);
		assert.equal(harnessB.sentMessages.length, 1);
		const sent = harnessB.sentMessages[0].message as { customType: string; content: string; display: boolean };
		assert.equal(sent.customType, "consistency/handoff");
		assert.equal(sent.display, true);
		assert.match(sent.content, /来源项目：.*alpha/);
		assert.match(sent.content, /关键结论是保留回滚与重读/);
		assert.ok(b.notes.some((note) => note.includes("已导入上下文包 课程交接")));

		await commandB("import 不存在的包", b.ctx);
		assert.ok(b.notes.some((note) => note.includes("没有找到上下文包“不存在的包”")));
	} finally {
		if (previousBundleDir === undefined) delete process.env[BUNDLE_DIR_ENV];
		else process.env[BUNDLE_DIR_ENV] = previousBundleDir;
		rmSync(dir, { recursive: true, force: true });
	}
});

function addSession(cwd: string, dir: string, userText: string, name: string, at: number): string {
	const manager = SessionManager.create(cwd, dir);
	manager.appendMessage({
		role: "user",
		content: [{ type: "text", text: userText }],
		timestamp: at,
	} as unknown as Parameters<typeof manager.appendMessage>[0]);
	manager.appendMessage({
		role: "assistant",
		content: [{ type: "text", text: "完成" }],
		api: "openai-completions",
		provider: "test",
		model: "test",
		usage: {
			input: 0,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 0,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: "stop",
		timestamp: at,
	} as unknown as Parameters<typeof manager.appendMessage>[0]);
	manager.appendSessionInfo(name);
	const file = manager.getSessionFile();
	assert.ok(file);
	return file;
}

test("/ctx sessions、/ctx all、/ctx search 与上下文面板：列出并切换本项目和跨项目会话", async () => {
	const dir = mkdtempSync(join(tmpdir(), "consistency-ctx-sessions-"));
	const root = join(dir, "sessions");
	const previousRoot = process.env[SESSIONS_ROOT_ENV];
	process.env[SESSIONS_ROOT_ENV] = root;
	try {
		const projectA = join(dir, "alpha");
		const projectB = join(dir, "beta");
		mkdirSync(projectA, { recursive: true });
		mkdirSync(projectB, { recursive: true });
		mkdirSync(root, { recursive: true });

		const sessionA1 = addSession(projectA, root, "整理需求文档", "旧会话", Date.parse("2026-12-16T08:00:00.000Z"));
		const sessionA2 = addSession(projectA, root, "实现上下文管理", "新会话", Date.parse("2026-12-17T08:00:00.000Z"));
		const sessionB = addSession(
			projectB,
			root,
			"另一个项目的独有词 修复登录",
			"跨项目会话",
			Date.parse("2026-12-17T09:00:00.000Z"),
		);

		const harness = createHarness();
		let chooser: (title: string, options: string[]) => string | undefined = () => undefined;
		const current = createCtx(projectA, [], { value: false }, {
			sessionId: "current-a",
			sessionFile: sessionA2,
			sessionDir: root,
			select: (title, options) => chooser(title, options),
		});
		const command = harness.commands.get("ctx");
		assert.ok(command);

		// 本项目会话：按修改时间倒序展示，当前会话带 [当前] 标记
		await command("sessions", current.ctx);
		const projectOptions = current.selectCalls[0].options;
		assert.equal(projectOptions.length, 2);
		assert.match(projectOptions[0], /^1\. \[当前\] 新会话 · /);
		assert.match(projectOptions[1], /^2\. 旧会话 · /);

		chooser = (_title, options) => options.find((option) => option.includes("旧会话"));
		await command("sessions", current.ctx);
		assert.equal(current.switchPaths.length, 1);
		assert.equal(current.switchPaths[0], sessionA1);

		// 跨项目：所有项目的会话都列出，带项目名
		chooser = (_title, options) => options.find((option) => option.includes("跨项目会话"));
		await command("all", current.ctx);
		const allOptions = current.selectCalls[2].options;
		assert.equal(allOptions.length, 3);
		assert.ok(allOptions.some((option) => option.includes("[alpha]")));
		assert.ok(allOptions.some((option) => option.includes("[beta]")));
		assert.equal(current.switchPaths.length, 2);
		assert.equal(current.switchPaths[1], sessionB);

		// 搜索：只在另一个项目出现的词
		chooser = (_title, options) => options.find((option) => option.includes("跨项目会话"));
		await command("search 独有词", current.ctx);
		const searchTitle = current.selectCalls[3].title;
		assert.match(searchTitle, /关键字：独有词/);
		const searchOptions = current.selectCalls[3].options;
		assert.equal(searchOptions.length, 1);
		assert.match(searchOptions[0], /匹配：/);
		assert.equal(current.switchPaths.length, 3);
		assert.equal(current.switchPaths[2], sessionB);

		await command("search 绝对不存在的词", current.ctx);
		assert.ok(current.notes.some((note) => note.includes("没有找到包含“绝对不存在的词”的会话")));

		// 桌面小面板使用的上下文档：当前会话排第一，包含本项目和其他项目会话、搜索结果
		const board = await buildExternalContext(current.ctx, { searchKeyword: "独有词" });
		assert.equal(board.project, "alpha");
		assert.equal(board.sessionId, "current-a");
		assert.equal(board.sessions[0].current, true);
		assert.equal(board.sessions[0].path, sessionA2);
		assert.ok(board.sessions.some((session) => session.title === "旧会话" && session.sameProject));
		assert.ok(board.sessions.some((session) => session.title === "跨项目会话" && !session.sameProject));
		assert.equal(board.search?.keyword, "独有词");
		assert.equal(board.search?.results.length, 1);
		assert.match(board.search?.results[0].snippet ?? "", /独有词/);

		// 面板点击会话时使用 /ctx switch <路径>
		await command(`switch ${sessionA1}`, current.ctx);
		assert.equal(current.switchPaths.at(-1), sessionA1);

		// 上下文面板：显示当前会话、最近会话与命令提示，再执行一次 /ctx 关闭
		await command("show", current.ctx);
		const lines = current.widgets.get(CONTEXT_PANEL_KEY) as string[];
		assert.ok(Array.isArray(lines));
		assert.match(lines[0], /^上下文管理（会话 current- · /);
		assert.ok(lines.some((line) => line.includes("最近会话（本项目 2 个）")));
		assert.ok(lines.some((line) => line.includes("上下文包（")));
		assert.ok(lines.some((line) => line.includes("/ctx sessions")));
		await command("", current.ctx);
		assert.equal(current.widgets.get(CONTEXT_PANEL_KEY), undefined);
	} finally {
		if (previousRoot === undefined) delete process.env[SESSIONS_ROOT_ENV];
		else process.env[SESSIONS_ROOT_ENV] = previousRoot;
		rmSync(dir, { recursive: true, force: true });
	}
});
