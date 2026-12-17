#!/usr/bin/env node
// 一键检查：扩展自动化测试、桌面小面板服务与接口、关键文件是否齐全。
// 用法：node tools/verify-all.mjs
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = dirname(dirname(fileURLToPath(import.meta.url)));
const results = [];

function record(name, ok, detail) {
	results.push({ name, ok, detail });
	console.log(`${ok ? "[通过]" : "[失败]"} ${name}${detail ? "：" + detail : ""}`);
}

function stripAnsi(text) {
	return text.replace(/\x1b\[[0-9;]*m/g, "");
}

function sleep(ms) {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

function checkKeyFiles() {
	const files = [
		"packages/coding-agent/dist/cli.js",
		".pi/extensions/session-consistency/index.ts",
		".pi/extensions/session-consistency/context.ts",
		".pi/extensions/session-consistency/context-store.ts",
		".pi/extensions/session-consistency/context-commands.ts",
		".pi/extensions/session-consistency/bridge.ts",
		"tools/panel-server.mjs",
		"tools/consistency-panel.ps1",
		"tools/prepare-demo.ps1",
		"tools/run-demo.ps1",
		"tools/prepare-other-project.ps1",
		"tools/run-other-project.ps1",
		"docs/06-feature-proposal.md",
	];
	const missing = files.filter((file) => !existsSync(join(repo, file)));
	if (missing.length > 0) {
		record("关键文件存在", false, `缺少 ${missing.join("、")}。如果缺少 dist/cli.js，先在仓库根目录执行 npm ci --ignore-scripts 和 npm run build:offline`);
		return;
	}
	record("关键文件存在", true, `${files.length} 个文件齐全`);
}

function getTestFiles() {
	const dir = join(repo, ".pi/extensions/session-consistency/test");
	return readdirSync(dir)
		.filter((file) => file.endsWith(".test.ts"))
		.sort()
		.map((file) => join(".pi/extensions/session-consistency/test", file));
}

function lastNumber(output, label) {
	const pattern = new RegExp(`(?:\\u2139|i)\\s+${label}\\s+(\\d+)`, "g");
	const matches = [...output.matchAll(pattern)];
	if (matches.length === 0) return undefined;
	return Number(matches[matches.length - 1][1]);
}

function runAutoTests() {
	const files = getTestFiles();
	if (files.length === 0) {
		record("自动化测试", false, "没有找到测试文件");
		return;
	}
	const started = Date.now();
	const result = spawnSync(process.execPath, ["--import", "tsx", "--test", ...files], {
		cwd: repo,
		encoding: "utf8",
		timeout: 240000,
		env: { ...process.env, NO_COLOR: "1" },
	});
	const output = stripAnsi(`${result.stdout ?? ""}\n${result.stderr ?? ""}`);
	const tests = lastNumber(output, "tests");
	const pass = lastNumber(output, "pass");
	const fail = lastNumber(output, "fail");
	const seconds = ((Date.now() - started) / 1000).toFixed(1);
	if (result.error || result.status !== 0 || tests === undefined || pass !== tests || fail !== 0) {
		record("自动化测试", false, `退出码=${result.status ?? "无"}，tests=${tests ?? "未解析到"}，pass=${pass ?? "未解析到"}，fail=${fail ?? "未解析到"}`);
		const tail = output.split(/\r?\n/).slice(-25).join("\n");
		if (tail.trim()) console.error(tail);
		return;
	}
	record("自动化测试", true, `${tests} 项全部通过，用时 ${seconds} 秒，覆盖 ${files.length} 个测试文件`);
}

async function freePort() {
	return new Promise((resolve, reject) => {
		const server = createServer();
		server.on("error", reject);
		server.listen(0, "127.0.0.1", () => {
			const address = server.address();
			const port = typeof address === "object" && address ? address.port : 0;
			server.close(() => resolve(port));
		});
	});
}

async function waitForServer(base, timeoutMs) {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		try {
			const response = await fetch(`${base}/api/state`);
			if (response.ok) return;
		} catch {
			// 服务还未就绪
		}
		await sleep(150);
	}
	throw new Error("面板服务在限定时间内没有启动");
}

async function checkPanel() {
	const temp = mkdtempSync(join(tmpdir(), "pi-panel-verify-"));
	const port = await freePort();
	const child = spawn(process.execPath, ["tools/panel-server.mjs"], {
		cwd: repo,
		env: { ...process.env, TEMP: temp, TMP: temp, PI_CONSISTENCY_PANEL_PORT: String(port) },
		stdio: "ignore",
	});
	try {
		const base = `http://127.0.0.1:${port}`;
		await waitForServer(base, 8000);

		const html = await (await fetch(`${base}/`)).text();
		const markers = ["上下文管理", "ctxNameInput", "btnCtxExport", "btnUndo", "btnRefresh", "btnToggle"];
		const missing = markers.filter((marker) => !html.includes(marker));
		if (missing.length > 0) throw new Error(`面板页面缺少元素：${missing.join("、")}`);

		const sample = {
			updatedAt: Date.now(),
			status: "写入 0 文件 +0 −0 · 已读变化 0",
			reads: 0,
			staleReads: 0,
			undoable: 0,
			drift: [],
			writes: [],
			lastMessage: "",
			context: {
				sessionId: "verify1234",
				sessionName: "验证会话",
				sessionTitle: "验证会话",
				project: "verify-project",
				cwd: repo,
				messageCount: 0,
				sessions: [],
				bundles: [],
			},
		};
		writeFileSync(join(temp, "pi-session-consistency-state.json"), JSON.stringify(sample), "utf8");
		const state = await (await fetch(`${base}/api/state`)).json();
		if (state.context?.project !== "verify-project") throw new Error("状态文件没有原样转发");

		const post = await fetch(`${base}/api/cmd`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ command: "rename", payload: { name: "验证名称" } }),
		});
		if (!post.ok) throw new Error(`合法命令返回 ${post.status}`);
		const cmd = JSON.parse(readFileSync(join(temp, "pi-session-consistency-cmd.json"), "utf8"));
		if (cmd.command !== "rename" || cmd.payload?.name !== "验证名称") throw new Error("命令文件内容不正确");

		const bad = await fetch(`${base}/api/cmd`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ command: "bad-command" }),
		});
		if (bad.status !== 400) throw new Error(`非法命令没有返回 400，实际 ${bad.status}`);

		record("桌面小面板服务与接口", true, "页面、状态转发、带参数命令、非法命令校验正常");
	} finally {
		child.kill();
		await sleep(200);
		rmSync(temp, { recursive: true, force: true });
	}
}

async function main() {
	checkKeyFiles();
	runAutoTests();
	try {
		await checkPanel();
	} catch (error) {
		record("桌面小面板服务与接口", false, error instanceof Error ? error.message : String(error));
	}
	const failed = results.filter((item) => !item.ok);
	console.log("");
	console.log(`共 ${results.length} 项检查，通过 ${results.length - failed.length} 项，失败 ${failed.length} 项。`);
	if (failed.length > 0) process.exitCode = 1;
}

main().catch((error) => {
	console.error(error);
	process.exitCode = 1;
});
