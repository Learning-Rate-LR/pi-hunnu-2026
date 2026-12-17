// 会话一致性面板服务器：只监听 127.0.0.1，提供 http://127.0.0.1:17321 的页面与两个接口。
// 数据来源：扩展写的状态 JSON 文件；按钮写入命令 JSON 文件（与 V3 的 bridge.ts 一致）。
import http from "node:http";
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const STATE = join(tmpdir(), "pi-session-consistency-state.json");
const CMD = join(tmpdir(), "pi-session-consistency-cmd.json");
const PORT = Number(process.env.PI_CONSISTENCY_PANEL_PORT || 17321);
const HOST = "127.0.0.1";

const HTML = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>会话一致性</title>
<style>
:root {
  --bg1: #131a3a; --bg2: #2a1a4d; --bg3: #0d2436;
  --card: rgba(255,255,255,.07); --line: rgba(255,255,255,.12);
  --text: #eef0ff; --muted: #a7acd6;
  --mint: #6ee7b7; --amber: #fbbf24; --pink: #f472b6; --sky: #60a5fa; --red: #fb7185;
}
body.light {
  --bg1: #eef2ff; --bg2: #fdf2f8; --bg3: #ecfeff;
  --card: rgba(255,255,255,.82); --line: rgba(30,41,90,.15);
  --text: #1e2340; --muted: #5c6592;
}
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; }
body {
  font-family: "Microsoft YaHei UI", "Segoe UI", sans-serif;
  color: var(--text);
  background: linear-gradient(160deg, var(--bg1), var(--bg2) 55%, var(--bg3));
  background-attachment: fixed;
  padding: 8px;
  overflow-x: hidden;
  transition: background .4s;
}
body::before {
  content: ""; position: fixed; inset: -30%;
  background: radial-gradient(circle at 20% 20%, rgba(110,231,183,.16), transparent 45%),
              radial-gradient(circle at 85% 15%, rgba(244,114,182,.16), transparent 40%),
              radial-gradient(circle at 70% 90%, rgba(96,165,250,.18), transparent 45%);
  pointer-events: none; animation: drift 14s ease-in-out infinite alternate;
}
@keyframes drift { from { transform: translate(-2%, -1%); } to { transform: translate(2%, 2%); } }
.wrap { position: relative; max-width: 414px; margin: 0 auto; display: flex; flex-direction: column; gap: 12px; }
.card {
  background: var(--card); border: 1px solid var(--line); border-radius: 18px;
  backdrop-filter: blur(14px); box-shadow: 0 12px 34px rgba(5,8,30,.35);
  padding: 14px;
}
header.card { display: flex; align-items: center; gap: 12px; }
.avatar { width: 56px; height: 56px; flex: none; filter: drop-shadow(0 4px 10px rgba(255,214,120,.35)); animation: bob 3.2s ease-in-out infinite; }
@keyframes bob { 0%,100% { transform: translateY(0) rotate(-2deg); } 50% { transform: translateY(-4px) rotate(2deg); } }
.avatar .eye { animation: blink 4.2s infinite; transform-origin: center; }
@keyframes blink { 0%,94%,100% { transform: scaleY(1); } 96% { transform: scaleY(.08); } }
.avatar.alert { animation-duration: .9s; }
.title { font-size: 17px; font-weight: 700; letter-spacing: .3px; }
.sub { font-size: 11px; color: var(--muted); margin-top: 2px; }
.online { margin-left: auto; font-size: 11px; color: var(--muted); display: flex; align-items: center; gap: 6px; }
.dot { width: 9px; height: 9px; border-radius: 50%; background: var(--mint); box-shadow: 0 0 10px var(--mint); animation: pulse 1.6s infinite; }
.dot.off { background: var(--muted); box-shadow: none; animation: none; }
@keyframes pulse { 50% { opacity: .45; transform: scale(.8); } }
.theme { border: 1px solid var(--line); background: transparent; color: var(--text); border-radius: 10px; padding: 5px 9px; cursor: pointer; font-size: 12px; transition: transform .15s, background .2s; }
.theme:hover { transform: translateY(-1px); background: rgba(255,255,255,.1); }
.stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
.stat { background: rgba(255,255,255,.06); border: 1px solid var(--line); border-radius: 14px; padding: 10px 8px; text-align: center; transition: transform .2s; }
.stat:hover { transform: translateY(-2px); }
.stat .v { font-size: 21px; font-weight: 800; }
.stat .k { font-size: 10px; color: var(--muted); margin-top: 3px; }
.v.mint { color: var(--mint); } .v.amber { color: var(--amber); } .v.sky { color: var(--sky); } .v.red { color: var(--red); }
.status-line { margin-top: 10px; font-size: 12px; color: var(--muted); background: rgba(255,255,255,.05); border: 1px dashed var(--line); border-radius: 10px; padding: 7px 10px; }
.progress-head { display: flex; justify-content: space-between; font-size: 12px; color: var(--muted); margin-bottom: 7px; }
.bar { height: 10px; border-radius: 99px; background: rgba(255,255,255,.09); overflow: hidden; position: relative; }
.bar > i { display: block; height: 100%; width: 100%; border-radius: 99px; background: linear-gradient(90deg, var(--mint), var(--sky)); transition: width .7s cubic-bezier(.22,.9,.3,1), background .4s; }
.bar.warn > i { background: linear-gradient(90deg, var(--amber), var(--pink)); }
.bar.bad > i { background: linear-gradient(90deg, var(--red), var(--amber)); }
.bar > i::after { content: ""; position: absolute; inset: 0; background: linear-gradient(90deg, transparent, rgba(255,255,255,.35), transparent); animation: shine 2.4s infinite; }
@keyframes shine { from { transform: translateX(-100%); } to { transform: translateX(100%); } }
.tree { margin-top: 4px; }
.tree-root { display: flex; align-items: center; gap: 6px; cursor: pointer; user-select: none; font-weight: 700; font-size: 13px; padding: 4px 0; }
.caret { display: inline-block; transition: transform .25s; font-size: 10px; width: 12px; }
.collapsed .caret { transform: rotate(-90deg); }
.node-body { overflow: hidden; transition: max-height .35s ease, opacity .3s; opacity: 1; }
.collapsed .node-body { max-height: 0 !important; opacity: 0; }
.branch { margin-left: 16px; border-left: 1px dashed var(--line); padding-left: 12px; }
.branch-head { display: flex; align-items: center; gap: 6px; cursor: pointer; user-select: none; font-size: 12px; padding: 6px 0 4px; color: var(--muted); }
.branch-head b { color: var(--text); font-size: 12.5px; }
.leaf { display: flex; align-items: center; gap: 7px; padding: 5px 8px; border-radius: 9px; font-size: 12px; transition: background .2s, transform .2s; }
.leaf:hover { background: rgba(255,255,255,.07); transform: translateX(2px); }
.leaf .name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.leaf .meta { font-size: 10.5px; color: var(--muted); white-space: nowrap; }
.pill { font-size: 10px; padding: 2px 7px; border-radius: 99px; border: 1px solid var(--line); }
.pill.ok { color: var(--mint); border-color: rgba(110,231,183,.45); }
.pill.warn { color: var(--amber); border-color: rgba(251,191,36,.45); }
.pill.bad { color: var(--red); border-color: rgba(251,113,133,.45); }
.leaf.enter { animation: slideIn .45s cubic-bezier(.2,.8,.25,1); }
@keyframes slideIn { from { opacity: 0; transform: translateX(-14px); height: 0; padding-top: 0; padding-bottom: 0; } to { opacity: 1; transform: none; height: 26px; padding-top: 5px; padding-bottom: 5px; } }
.empty { font-size: 11.5px; color: var(--muted); padding: 4px 2px 2px 6px; }
.msg { font-size: 12px; color: var(--muted); min-height: 18px; transition: opacity .3s; }
.msg.hidden { opacity: 0; }
.buttons { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 8px; }
button.act {
  position: relative; overflow: hidden; border: none; border-radius: 14px; padding: 11px 6px;
  color: #fff; font-size: 12.5px; font-weight: 700; cursor: pointer; letter-spacing: .3px;
  background: linear-gradient(135deg, #6366f1, #8b5cf6);
  box-shadow: 0 8px 20px rgba(99,102,241,.35);
  transition: transform .15s cubic-bezier(.2,.9,.3,1.4), box-shadow .2s, filter .2s;
}
button.act:nth-child(2) { background: linear-gradient(135deg, #0ea5e9, #22d3ee); box-shadow: 0 8px 20px rgba(34,211,238,.32); }
button.act:nth-child(3) { background: linear-gradient(135deg, #f43f5e, #fb7185); box-shadow: 0 8px 20px rgba(244,63,94,.3); }
button.act:hover:not(:disabled) { transform: translateY(-2px) scale(1.02); filter: brightness(1.08); }
button.act:active:not(:disabled) { transform: translateY(0) scale(.97); }
button.act:disabled { filter: grayscale(.7) brighter(.2); opacity: .45; cursor: not-allowed; box-shadow: none; }
button.act::after { content: ""; position: absolute; inset: 0; background: radial-gradient(circle at var(--x,50%) var(--y,50%), rgba(255,255,255,.35), transparent 55%); opacity: 0; transition: opacity .3s; }
button.act.clicked::after { opacity: 1; }
button.act .ico { margin-right: 3px; }
.footer { font-size: 10px; color: var(--muted); text-align: center; opacity: .8; line-height: 1.5; }

/* context management card */
.ctx-head { display: flex; align-items: center; gap: 6px; cursor: pointer; user-select: none; font-size: 13px; font-weight: 700; padding: 2px 0; }
.ctx-head .caret { display: inline-block; width: 12px; font-size: 10px; transition: transform .25s; }
.ctx-card.collapsed .caret { transform: rotate(-90deg); }
.ctx-head .ctx-sub { margin-left: auto; font-size: 10.5px; font-weight: 400; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ctx-label { font-size: 11px; color: var(--muted); margin: 10px 0 4px; display: flex; align-items: center; gap: 6px; }
.ctx-row { display: flex; gap: 6px; margin-top: 8px; }
.ctx-input { flex: 1; min-width: 0; background: rgba(255,255,255,.08); border: 1px solid var(--line); color: var(--text); border-radius: 9px; padding: 7px 9px; font-size: 11.5px; outline: none; font-family: inherit; }
.ctx-input::placeholder { color: var(--muted); opacity: .8; }
.ctx-input:focus { border-color: rgba(110,231,183,.55); }
body.light .ctx-input { background: rgba(255,255,255,.6); }
.ctx-btn { flex: none; border: none; border-radius: 9px; padding: 7px 11px; font-size: 11.5px; font-weight: 700; color: #fff; cursor: pointer; background: linear-gradient(135deg, #0ea5e9, #22d3ee); box-shadow: 0 5px 12px rgba(34,211,238,.25); transition: transform .15s, filter .2s; }
.ctx-btn:hover { transform: translateY(-1px); filter: brightness(1.08); }
.ctx-btn:active { transform: scale(.97); }
.ctx-btn.export { background: linear-gradient(135deg, #6366f1, #8b5cf6); box-shadow: 0 5px 12px rgba(99,102,241,.25); }
.ctx-list { display: flex; flex-direction: column; gap: 4px; max-height: 152px; overflow-y: auto; margin-top: 4px; padding-right: 2px; }
.ctx-list::-webkit-scrollbar { width: 5px; }
.ctx-list::-webkit-scrollbar-thumb { background: var(--line); border-radius: 99px; }
.ctx-item { display: flex; flex-direction: column; gap: 2px; padding: 6px 8px; border: 1px solid var(--line); border-radius: 9px; background: rgba(255,255,255,.04); cursor: pointer; transition: background .2s, transform .2s, border-color .2s; }
.ctx-item:hover { background: rgba(255,255,255,.1); transform: translateX(2px); border-color: rgba(110,231,183,.35); }
.ctx-item.current { cursor: default; border-color: rgba(110,231,183,.45); }
.ctx-item.current:hover { transform: none; }
.ctx-item .row1 { display: flex; align-items: center; gap: 5px; min-width: 0; }
.ctx-item .title { flex: 1; min-width: 0; font-size: 11.5px; font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ctx-item .meta { font-size: 9.5px; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ctx-item .snippet { font-size: 9.5px; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ctx-empty { font-size: 10.5px; color: var(--muted); padding: 2px 4px; }

/* compact layout: fits a 346x560 window */
.wrap { max-width: 420px; width: calc(100vw - 20px); gap: 8px; margin: 0 auto; }
body { padding: 6px; font-size: 12px; }
.card { padding: 10px; border-radius: 14px; box-shadow: 0 6px 18px rgba(5,8,30,.3); }
header.card { gap: 8px; }
.avatar { width: 40px; height: 40px; }
.title { font-size: 14px; }
.sub { font-size: 10px; }
.online { font-size: 10px; gap: 4px; }
.dot { width: 7px; height: 7px; }
.theme { padding: 3px 7px; font-size: 11px; border-radius: 8px; }
.stats { gap: 6px; }
.stat { padding: 6px 4px; border-radius: 10px; }
.stat .v { font-size: 16px; }
.stat .k { font-size: 9px; margin-top: 1px; }
.status-line { padding: 4px 8px; font-size: 11px; margin-top: 6px; border-radius: 8px; }
.progress-head { font-size: 11px; margin-bottom: 4px; }
.bar { height: 7px; }
.tree-root { font-size: 12px; padding: 2px 0; }
.branch { margin-left: 10px; padding-left: 8px; }
.branch-head { font-size: 11px; padding: 3px 0 2px; }
.branch-head b { font-size: 11px; }
.leaf { font-size: 11px; padding: 3px 6px; gap: 5px; border-radius: 7px; }
.leaf .meta { font-size: 9px; }
.pill { font-size: 9px; padding: 1px 5px; }
.empty { font-size: 10.5px; padding: 2px 2px 0 4px; }
.msg { font-size: 10.5px; min-height: 14px; }
.buttons { gap: 6px; }
button.act { padding: 8px 4px; font-size: 11px; border-radius: 10px; }
button.act .ico { margin-right: 2px; }
.footer { font-size: 9px; }
.ctx-head { font-size: 12px; padding: 0; }
.ctx-head .ctx-sub { font-size: 9.5px; }
.ctx-label { font-size: 10px; margin: 7px 0 3px; }
.ctx-row { gap: 5px; margin-top: 6px; }
.ctx-input { font-size: 10.5px; padding: 5px 7px; border-radius: 8px; }
.ctx-btn { font-size: 10.5px; padding: 5px 8px; border-radius: 8px; }
.ctx-list { max-height: 130px; gap: 3px; }
.ctx-item { padding: 4px 6px; border-radius: 8px; }
.ctx-item .title { font-size: 10.5px; }
.ctx-item .meta, .ctx-item .snippet { font-size: 9px; }
.ctx-empty { font-size: 10px; }
.stats, .buttons { grid-template-columns: repeat(3, minmax(0, 1fr)); }
@media (max-width: 560px) {
  #onlineText { display: none; }
  .sub { display: none; }
  .title { font-size: 13px; }
  button.act { font-size: 10.5px; white-space: nowrap; padding: 8px 2px; }
  .pill { white-space: nowrap; }
}
@media (max-width: 470px) {
  .stats { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 4px; }
  .stat { padding: 5px 2px; }
  .stat .v { font-size: 13px; }
  .stat .k { font-size: 8px; }
  .buttons { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  button.act { padding: 9px 2px; font-size: 10.5px; }
  .leaf { flex-wrap: wrap; row-gap: 2px; }
  .leaf .name { flex: 1 1 calc(100% - 70px); }
  .leaf .meta { order: 3; flex: 1 1 100%; padding-left: 2px; }
  header.card { flex-wrap: wrap; }
  .online { margin-left: 0; }
}
</style>
</head>
<body>
<div class="wrap">
  <header class="card">
    <svg class="avatar" id="cat" viewBox="0 0 100 100" aria-hidden="true">
      <path d="M18 38 L22 8 L44 26 Z" fill="#ffd678"/>
      <path d="M82 38 L78 8 L56 26 Z" fill="#ffd678"/>
      <path d="M50 22 C76 22 90 40 88 58 C86 78 70 88 50 88 C30 88 14 78 12 58 C10 40 24 22 50 22 Z" fill="#ffd678"/>
      <ellipse class="eye" id="eyeL" cx="36" cy="50" rx="5.5" ry="7" fill="#3b2d1f"/>
      <ellipse class="eye" id="eyeR" cx="64" cy="50" rx="5.5" ry="7" fill="#3b2d1f"/>
      <path d="M45 62 Q50 67 55 62" stroke="#3b2d1f" stroke-width="2.4" fill="none" stroke-linecap="round"/>
    </svg>
    <div>
      <div class="title">会话一致性</div>
      <div class="sub" id="subtitle">Pi 会话文件审计</div>
    </div>
    <div class="online"><span class="dot" id="dot"></span><span id="onlineText">已连接</span></div>
    <button class="theme" id="theme" title="切换浅色/深色">浅色</button>
  </header>

  <section class="card">
    <div class="stats">
      <div class="stat"><div class="v mint" id="vFiles">0</div><div class="k">写入文件</div></div>
      <div class="stat"><div class="v sky" id="vDiff">+0 −0</div><div class="k">增删行数</div></div>
      <div class="stat"><div class="v amber" id="vStale">0</div><div class="k">已读变化</div></div>
    </div>
    <div class="status-line" id="statusLine">等待 Pi 启动…</div>
    <div class="progress-head"><span>一致性</span><span id="healthText">100%</span></div>
    <div class="bar" id="bar"><i id="barFill"></i></div>
  </section>

  <section class="card">
    <div class="tree">
      <div class="tree-root" id="rootHead"><span class="caret">▾</span> 本会话 <span class="pill ok" id="rootPill">活动</span></div>
      <div class="node-body" id="rootBody">
        <div class="branch" id="branchReads">
          <div class="branch-head"><span class="caret">▾</span> <b>读取的文件</b> <span id="readsCount"></span></div>
          <div class="node-body" id="readsBody"><div class="empty">还没有读取文件</div></div>
        </div>
        <div class="branch" id="branchWrites">
          <div class="branch-head"><span class="caret">▾</span> <b>写入的文件</b> <span id="writesCount"></span></div>
          <div class="node-body" id="writesBody"><div class="empty">还没有写入文件</div></div>
        </div>
      </div>
    </div>
    <div class="msg hidden" id="msg"></div>
  </section>

  <section class="card">
    <div class="buttons">
      <button class="act" id="btnUndo"><span class="ico">↩</span>撤销一步</button>
      <button class="act" id="btnRefresh"><span class="ico">⟳</span>重读变化</button>
      <button class="act" id="btnToggle"><span class="ico">▤</span>面板 /sync</button>
    </div>
    <div class="footer" id="footer">撤销：可回滚 0 步 · 变化 0 个 · 按钮点击后由 Pi 执行</div>
  </section>

  <section class="card ctx-card" id="ctxCard" style="display:none">
    <div class="ctx-head" id="ctxHead">
      <span class="caret">▾</span><b>上下文管理</b>
      <span class="pill ok" id="ctxPill">0 个包</span>
      <span class="ctx-sub" id="ctxSessionLine">等待会话…</span>
    </div>
    <div class="node-body" id="ctxBody">
      <div class="ctx-row">
        <input class="ctx-input" id="ctxNameInput" maxlength="60" placeholder="会话名称，回车保存" />
        <button class="ctx-btn" id="btnCtxName">命名</button>
      </div>
      <div class="ctx-label">会话（点击切换）</div>
      <div class="ctx-list" id="ctxSessions"></div>
      <div class="ctx-row">
        <input class="ctx-input" id="ctxSearchInput" maxlength="60" placeholder="搜索会话内容" />
        <button class="ctx-btn" id="btnCtxSearch">搜索</button>
      </div>
      <div class="ctx-list" id="ctxSearchResults" style="display:none"></div>
      <div class="ctx-row">
        <input class="ctx-input" id="ctxExportInput" maxlength="60" placeholder="上下文包名称（留空自动命名）" />
        <button class="ctx-btn export" id="btnCtxExport">导出</button>
      </div>
      <div class="ctx-label">上下文包（点击导入）</div>
      <div class="ctx-list" id="ctxBundles"></div>
    </div>
  </section>
</div>
<script>
(function () {
  var lastText = "";
  var seenKeys = {};
  var collapsed = { reads: false, writes: false };
  var online = true;
  var ESC = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };
  var $ = function (id) { return document.getElementById(id); };
  if (location.search.indexOf("theme=light") >= 0) {
    document.body.classList.add("light");
    $("theme").textContent = "深色";
  }
  if (location.search.indexOf("debug") >= 0) {
    setInterval(function () {
      document.title = "w=" + window.innerWidth + " d=" + document.documentElement.clientWidth + " s=" + document.body.scrollWidth;
    }, 400);
  }

  function setOnline(ok) {
    online = ok;
    $("dot").className = "dot" + (ok ? "" : " off");
    $("onlineText").textContent = ok ? "已连接" : "未连接";
  }

  async function send(command, payload, button) {
    try {
      var body = { command: command };
      if (payload) body.payload = payload;
      await fetch("/api/cmd", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      if (button) {
        button.classList.add("clicked");
        setTimeout(function () { button.classList.remove("clicked"); }, 420);
      }
    } catch (e) {
      setOnline(false);
    }
  }

  function leaf(key, html, newMap) {
    var isNew = !seenKeys[key];
    newMap[key] = true;
    return '<div class="leaf' + (isNew ? " enter" : "") + '">' + html + "</div>";
  }

  function ctxSessionHtml(s, withSnippet) {
    var cls = "ctx-item" + (s.current ? " current" : "");
    var badge = s.current ? '<span class="pill ok">当前</span>' : '<span class="pill">' + ESC(s.project || "") + "</span>";
    var meta = (s.sameProject ? "本项目" : (s.project || "其他项目")) + " · " + (s.when || "") + " · " + (s.messageCount || 0) + " 条";
    return '<div class="' + cls + '" data-path="' + encodeURIComponent(s.path || "") + '" title="' + ESC(meta) + '">' +
      '<div class="row1">' + badge + '<span class="title">' + ESC(s.title || "空会话") + "</span></div>" +
      '<div class="meta">' + ESC(meta) + "</div>" +
      (withSnippet && s.snippet ? '<div class="snippet">匹配：' + ESC(s.snippet) + "</div>" : "") +
      "</div>";
  }

  function renderContext(context) {
    if (!context) {
      $("ctxCard").style.display = "none";
      return;
    }
    $("ctxCard").style.display = "";
    var bundles = context.bundles || [];
    $("ctxPill").textContent = bundles.length + " 个包";
    $("ctxSessionLine").textContent = "会话 " + String(context.sessionId || "").slice(0, 8) + " · " + (context.sessionTitle || "未命名");

    var nameInput = $("ctxNameInput");
    if (document.activeElement !== nameInput) nameInput.value = context.sessionName || "";

    var sessions = context.sessions || [];
    var html = "";
    sessions.forEach(function (s) { html += ctxSessionHtml(s, false); });
    $("ctxSessions").innerHTML = html || '<div class="ctx-empty">还没有其它会话</div>';

    var search = context.search;
    var resultsEl = $("ctxSearchResults");
    if (search && search.keyword) {
      resultsEl.style.display = "";
      var res = search.results || [];
      var rhtml = "";
      res.forEach(function (s) { rhtml += ctxSessionHtml(s, true); });
      resultsEl.innerHTML = rhtml || '<div class="ctx-empty">没有匹配的会话</div>';
    } else {
      resultsEl.style.display = "none";
      resultsEl.innerHTML = "";
    }

    var bhtml = "";
    bundles.forEach(function (b) {
      bhtml += '<div class="ctx-item" data-bundle="' + encodeURIComponent(b.name || "") + '" title="点击导入这个上下文包">' +
        '<div class="row1"><span class="pill ok">导入</span><span class="title">' + ESC(b.name || "") + "</span></div>" +
        '<div class="meta">' + ESC((b.project || "") + " · " + (b.when || "") + " · " + (b.conversations || 0) + " 条对话 · " + (b.readFiles || 0) + " 个文件") + "</div></div>";
    });
    $("ctxBundles").innerHTML = bhtml || '<div class="ctx-empty">还没有上下文包，导出后会出现在这里</div>';
  }

  function render(state) {
    var drift = state.drift || [];
    var writes = state.writes || [];
    var added = 0, removed = 0, failures = 0;
    writes.forEach(function (w) { added += Number(w.added) || 0; removed += Number(w.removed) || 0; failures += Number(w.failures) || 0; });
    var stale = Number(state.staleReads) || 0;
    var undoable = Number(state.undoable) || 0;

    $("vFiles").textContent = writes.length;
    $("vDiff").textContent = "+" + added + " −" + removed;
    $("vStale").textContent = stale;
    $("statusLine").textContent = state.status || "写入 0 文件 +0 −0 · 已读变化 0";
    $("footer").textContent = "撤销：可回滚 " + undoable + " 步 · 变化 " + stale + " 个 · 按钮点击后由 Pi 执行";

    var health = stale > 0 ? Math.max(40, 100 - 25 * stale) : 100;
    $("barFill").style.width = health + "%";
    $("bar").className = "bar" + (stale > 0 ? (health <= 75 ? " bad" : " warn") : "");
    $("healthText").textContent = health + "%" + (stale > 0 ? " · 有变化待重读" : "");

    $("cat").className = "avatar" + (stale > 0 ? " alert" : "");
    $("subtitle").textContent = stale > 0 ? "有已读文件发生变化" : (writes.length > 0 ? "有写入可回滚" : "Pi 会话文件审计");
    $("rootPill").textContent = stale > 0 ? "有变化" : (writes.length > 0 ? "写入中" : "正常");
    $("rootPill").className = "pill " + (stale > 0 ? "bad" : (writes.length > 0 ? "warn" : "ok"));

    var newKeys = {};
    var readsHtml = "";
    if (drift.length === 0) {
      readsHtml = '<div class="empty">还没有检测到已读变化</div>';
    } else {
      drift.forEach(function (item) {
        var kind = item.kind === "read-deleted" ? "已删除" : "已修改";
        var cls = item.kind === "read-deleted" ? "bad" : "warn";
        var time = "";
        try { var d = new Date(item.readAt); time = ("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2); } catch (e) {}
        readsHtml += leaf("r:" + item.path, '<span class="pill ' + cls + '">' + kind + '</span><span class="name" title="' + ESC(item.path) + '">' + ESC(item.path) + '</span><span class="meta">' + time + ' 读取</span>', newKeys);
      });
    }
    $("readsBody").innerHTML = readsHtml;
    $("readsCount").textContent = "(" + drift.length + ")";

    var writesHtml = "";
    if (writes.length === 0) {
      writesHtml = '<div class="empty">还没有写入文件</div>';
    } else {
      writes.forEach(function (w) {
        var meta = (w.tool || "edit") + " " + w.calls + " 次  +" + w.added + " −" + w.removed + (Number(w.failures) > 0 ? "  失败 " + w.failures + " 次" : "");
        var extra = Number(w.failures) > 0 ? '<span class="pill bad">失败</span>' : '<span class="pill ok">可回滚</span>';
        writesHtml += leaf("w:" + w.path, extra + '<span class="name" title="' + ESC(w.path) + '">' + ESC(w.path) + '</span><span class="meta">' + ESC(meta) + '</span>', newKeys);
      });
    }
    $("writesBody").innerHTML = writesHtml;
    $("writesCount").textContent = "(" + writes.length + ")";

    // 新出现的条目自动展开对应分组
    if (drift.length > 0) collapsed.reads = false;
    if (writes.length > 0) collapsed.writes = false;
    $("branchReads").classList.toggle("collapsed", collapsed.reads);
    $("branchWrites").classList.toggle("collapsed", collapsed.writes);

    var msg = state.lastMessage || "";
    $("msg").textContent = msg;
    $("msg").classList.toggle("hidden", !msg);

    $("btnUndo").disabled = undoable === 0;
    $("btnRefresh").disabled = drift.length === 0;
    seenKeys = newKeys;
    renderContext(state.context);
  }

  async function tick() {
    try {
      var response = await fetch("/api/state", { cache: "no-store" });
      var text = await response.text();
      if (!response.ok) throw new Error("bad");
      setOnline(true);
      if (text !== lastText) {
        lastText = text;
        render(JSON.parse(text));
      }
    } catch (e) {
      setOnline(false);
    }
  }

  function bindGroup(id, stateEl, key) {
    $(id).addEventListener("click", function () {
      collapsed[key] = !collapsed[key];
      $(stateEl).classList.toggle("collapsed", collapsed[key]);
    });
  }
  bindGroup("branchReads", "readsBody", "reads");
  bindGroup("branchWrites", "writesBody", "writes");

  $("btnUndo").addEventListener("click", function () { send("undo", null, this); });
  $("btnRefresh").addEventListener("click", function () { send("refresh", null, this); });
  $("btnToggle").addEventListener("click", function () { send("toggle", null, this); });

  var ctxCollapsed = false;
  $("ctxHead").addEventListener("click", function () {
    ctxCollapsed = !ctxCollapsed;
    $("ctxCard").classList.toggle("collapsed", ctxCollapsed);
  });
  $("ctxSessions").addEventListener("click", function (e) {
    var item = e.target.closest(".ctx-item");
    if (!item) return;
    var path = decodeURIComponent(item.getAttribute("data-path") || "");
    if (path) send("switch-session", { path: path }, null);
  });
  $("ctxSearchResults").addEventListener("click", function (e) {
    var item = e.target.closest(".ctx-item");
    if (!item) return;
    var path = decodeURIComponent(item.getAttribute("data-path") || "");
    if (path) send("switch-session", { path: path }, null);
  });
  $("ctxBundles").addEventListener("click", function (e) {
    var item = e.target.closest(".ctx-item");
    if (!item) return;
    var name = decodeURIComponent(item.getAttribute("data-bundle") || "");
    if (name) send("import", { name: name }, null);
  });
  function sendRename() {
    var name = $("ctxNameInput").value.trim();
    if (name) send("rename", { name: name }, $("btnCtxName"));
  }
  function sendSearch() {
    send("search", { keyword: $("ctxSearchInput").value.trim() }, $("btnCtxSearch"));
  }
  function sendExport() {
    send("export", { name: $("ctxExportInput").value.trim() }, $("btnCtxExport"));
  }
  $("btnCtxName").addEventListener("click", sendRename);
  $("ctxNameInput").addEventListener("keydown", function (e) { if (e.key === "Enter") sendRename(); });
  $("btnCtxSearch").addEventListener("click", sendSearch);
  $("ctxSearchInput").addEventListener("keydown", function (e) { if (e.key === "Enter") sendSearch(); });
  $("btnCtxExport").addEventListener("click", sendExport);
  $("ctxExportInput").addEventListener("keydown", function (e) { if (e.key === "Enter") sendExport(); });

  document.querySelectorAll("button.act").forEach(function (b) {
    b.addEventListener("pointermove", function (e) {
      var rect = b.getBoundingClientRect();
      b.style.setProperty("--x", (e.clientX - rect.left) + "px");
      b.style.setProperty("--y", (e.clientY - rect.top) + "px");
    });
  });

  $("theme").addEventListener("click", function () {
    document.body.classList.toggle("light");
    this.textContent = document.body.classList.contains("light") ? "深色" : "浅色";
  });

  $("rootHead").addEventListener("click", function () {
    $("rootBody").classList.toggle("collapsed");
  });

  tick();
  setInterval(tick, 500);
})();
</script>
</body>
</html>`;

const server = http.createServer((req, res) => {
	const url = new URL(req.url ?? "/", "http://" + HOST);
	if (req.method === "GET" && url.pathname === "/") {
		res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
		res.end(HTML);
		return;
	}
	if (req.method === "GET" && url.pathname === "/api/state") {
		let body = "{}";
		try {
			body = readFileSync(STATE, "utf8");
		} catch {
			body = "{}";
		}
		res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
		res.end(body);
		return;
	}
	if (req.method === "POST" && url.pathname === "/api/cmd") {
		let data = "";
		req.on("data", (chunk) => {
			data += chunk;
			if (data.length > 4096) req.destroy();
		});
		req.on("end", () => {
			try {
				const parsed = JSON.parse(data || "{}");
				const command = typeof parsed.command === "string" ? parsed.command : "";
				const allowed = new Set([
					"undo",
					"refresh",
					"toggle",
					"search",
					"switch-session",
					"rename",
					"export",
					"import",
				]);
				if (!allowed.has(command)) {
					res.writeHead(400, { "content-type": "application/json" });
					res.end(JSON.stringify({ ok: false, error: "unknown command" }));
					return;
				}
				const record = { seq: Date.now(), command };
				const source = parsed.payload && typeof parsed.payload === "object" && !Array.isArray(parsed.payload) ? parsed.payload : null;
				if (source) {
					const payload = {};
					for (const key of ["path", "name", "keyword"]) {
						if (typeof source[key] === "string") payload[key] = source[key].slice(0, 2048);
					}
					if (Object.keys(payload).length > 0) record.payload = payload;
				}
				writeFileSync(CMD, JSON.stringify(record), "utf8");
				res.writeHead(200, { "content-type": "application/json" });
				res.end(JSON.stringify({ ok: true }));
			} catch {
				res.writeHead(400, { "content-type": "application/json" });
				res.end(JSON.stringify({ ok: false }));
			}
		});
		return;
	}
	res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
	res.end("not found");
});

server.listen(PORT, HOST, () => {
	console.log("session-consistency panel: http://" + HOST + ":" + PORT);
});
