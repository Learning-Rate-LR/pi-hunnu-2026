# 实践课6：Pi Agent 已有功能分析与需求设计

本文档是小组在课程版 Pi 上完成的需求分析记录，内容包括基线版本、现状实测、需求定义、数据模型、实现思路、验收条件和演示步骤，供实践课7、实践课8 继续使用。

## 1. 基本信息

| 项目 | 内容 |
|---|---|
| 组号 | 第 14 组 |
| 大作业汇报主题 | 会话读写的可追溯与可回滚：Pi Agent 文件一致性扩展 |
| 小组需求 Issue | #6 <https://github.com/Learning-Rate-LR/pi-hunnu-2026/issues/6> |
| 小组组织仓库 | <https://github.com/Learning-Rate-LR/pi-hunnu-2026> |
| 基线提交号 | `1e0fe20497ede31346957636d1ee38a2e61f69d0`（`git rev-parse HEAD`，分支 `main`） |
| 源码入口 | `node .\packages\coding-agent\dist\cli.js`，`--version` 返回 `0.86.1` |
| 实验机器 | Windows 11 25H2，Node.js v24.14.0，npm 11.9.0 |
| 实验模型 | `deepseek/deepseek-flash`、`deepseek-v4-pro`（两次会话使用同一模型做对照） |
| 实现形式 | 项目级扩展 `.pi/extensions/session-consistency/`，不修改 `packages/**` |
| 功能范围 | 会话内文件读写的记录、检查、回滚与重读，统一为"会话与工作区一致性检查" |

## 2. 选定的使用场景

Pi 在本课程里的主要用法是"改仓库里的代码、按交接单继续干活"。在这个用法里，会话中关于文件的信息和磁盘上的真实状态会分叉，出现两个具体问题：

**问题一（读侧）**：会话里保留的是读文件那一刻的内容。会话恢复（`-c`）后，磁盘上的交接单、源码可能已经被别人改过，但会话里仍是旧值，用户照着旧内容继续干活。

实践课5 的实测已经出现这种情况：恢复会话后，Pi 能凭历史消息写出交接单里的启动命令 `npm run demo -- --profile river-843`，而这条命令来自上一次读取时的内容。如果两次会话之间交接单被改动，恢复会话的人没有任何提示。

**问题二（写侧）**：会话内 Pi 写入的文件没有记录清单，也没有按次撤回的手段。改错了只能让模型再写一次，或者退出会话用 `git checkout` 恢复。

两个问题的共同点：会话内关于文件的信息与磁盘真实状态可能不一致，而课程版 Pi 没有检查与纠正的入口。功能因此定为"会话一致性的记录、检查、回滚与重读"。

## 3. 现状分析

### 3.1 实测一：会话写入后没有改动清单

在演示仓库 `pi-feature-demo` 中让 Pi 修改 `demo.txt`：

```powershell
node .\packages\coding-agent\dist\cli.js -p "把当前目录 demo.txt 第一行的 TODO 改成 DONE，只改这一行，不要改其他文件。" --model deepseek/deepseek-flash
```

模型的回复说明它通过读取、编辑 `demo.txt` 完成修改，回复文本中没有文件清单。随后检查工作区：

```text
PS> git status --short
 M demo.txt

PS> git diff --stat
 demo.txt | 2 +-
 1 file changed, 1 insertion(+), 1 deletion(-)
```

`git` 只能说明"工作区有改动"，无法说明改动来自哪次会话、改了几次、用的是哪个工具。

### 3.2 实测二：写错后没有会话内撤回

把 `demo.txt` 恢复成三行并提交，再让 Pi 精简内容：

```powershell
node .\packages\coding-agent\dist\cli.js -p "把当前目录 demo.txt 精简成两行：只保留第一行和第三行，删掉中间那行。" --model deepseek/deepseek-flash
```

模型删掉了一行，并在回复中提示"如果那行原本才是该保留的说明，告诉我，我可以还原"。这条提示说明恢复动作仍要交给模型再写一次，而不是一条确定性的撤回命令。

```text
PS> git diff --stat
 demo.txt | 1 -
 1 file changed, 1 deletion(-)
```

从 `packages/coding-agent/src/modes/interactive/interactive-mode.ts` 的命令分发中检索 `undo`、`revert`、`rollback`、`restore`，结果为空。现有 25 个斜杠命令是：`/export`、`/copy`、`/session`、`/tree`、`/model`、`/thinking`、`/compact`、`/new`、`/resume`、`/fork`、`/clone`、`/import`、`/share`、`/name`、`/settings`、`/scoped-models`、`/trust`、`/reload`、`/hotkeys`、`/debug`、`/login`、`/logout`、`/changelog`、`/bug`、`/quit`。

### 3.3 实测三：恢复会话后仍是旧内容

组内用临时交接单做了离线对照，并用课程版 CLI 的 RPC 接口检查恢复后的会话消息。操作与结果：

| 操作 | 实测结果 |
|---|---|
| 先用 `read` 读取交接单并存入会话，再把磁盘文件里的命令从 `--profile alpha` 改成 `--profile bravo` | 重新调用 `read` 返回 `--profile bravo` |
| 用 `-c` 恢复原会话，查看历史中的 `read` 工具结果 | 历史 `read` 结果仍是 `--profile alpha` |
| 通过 RPC 新建会话，再查询消息 | 新会话消息数为 `0` |

结论：恢复的是**上下文里的旧值**，Pi 不会在恢复时检查磁盘上的文件是否已经变化，也不会提示用户。

### 3.4 现状分析表

| 用户想完成什么 | 原版如何操作，实际结果是什么 | 哪些需求还无法完成，遇到了什么问题 |
|---|---|---|
| 恢复会话后确认"我上次读到的内容是不是已经过期" | 直接 `-c` 恢复，历史工具结果原样保留；客户端不读取文件、不比对磁盘 | 没有任何检查与提示。用户只能自己记得"上次读的是什么时候的文件"，或手动再读一遍 |
| 会话结束后确认"这次会话改了哪些文件、各改了多少行" | 回翻聊天记录里每一条 `edit`/`write` 工具卡片，或 `/export` 导出完整会话后查找 | 缺少会话维度的汇总；工具卡片按时间散落，文件一多无法一眼看全 |
| 同一文件改了几次、一次 `edit` 改了几处 | 每次工具调用单独显示参数与结果，没有按文件聚合 | 不区分"调用次数"与"替换处数" |
| 改错了撤回上一次写入 | 让模型再写一次，或退出会话用 `git checkout -- <file>` | 模型重写不保证正确；`git` 恢复到最近一次提交，会连带丢弃同文件的其他手工改动；新建文件在 `git` 里是未跟踪状态 |
| 判断改动是否由本次会话产生 | `git status --short` 显示 ` M demo.txt`，`git diff --stat` 显示 `1 file changed` | `git` 反映工作区状态，不区分会话；同一工作区跑过多轮会话时无法归属 |
| 会话切换后的统计归属 | `/new` 新建、`/compact` 压缩上下文 | 没有记录时会话边界不清晰，跨会话统计会混入上一次会话的改动 |

### 3.5 已有等价能力的核对结论

| 可能等价的能力 | 实测或源码核对结果 | 是否可替代本次需求 |
|---|---|---|
| `read` 工具本身 | 返回内容与截断信息，`ReadToolDetails` 只有 `truncation`（`src/core/tools/read.ts`），不记录文件指纹 | 否，无法判断"读过之后变没变" |
| 全仓库检索 `changed since`、`stale`、`mtimeMs` | 命中的都是扩展上下文过期（`core/extensions/*`），没有文件级新鲜度检查 | 否 |
| `git status` / `git diff` / `git checkout` | 工作区维度；可恢复已跟踪文件到最近提交，但无法按会话、按次回滚，且会连带丢弃同文件的其他改动 | 否 |
| `/export` | 导出完整会话（HTML 或 `.jsonl`） | 否，只能作为人工查证的原始材料 |
| `/copy`、`/session`、`/tree` | 复制最后一条助手消息、显示会话信息、显示会话树 | 否 |
| 底部状态栏 | 上下文用量、token 与费用 | 否，只统计用量 |
| 扩展示例 `plan-mode` | 整体禁用写工具（`tool_call` 中 `block`），是"全禁"而非"逐次确认"，也不提供回滚 | 否 |
| 扩展示例 `sandbox` | 对 `bash` 做操作系统级文件与网络限制，不覆盖内置 `write`/`edit` | 否 |

结论：课程版 Pi 目前没有"会话级文件读写记录 + 恢复时新鲜度检查 + 按次回滚"的能力，本次需求成立。

## 4. 需求定义

### 4.1 谁在什么场景下需要什么结果

| 项目 | 内容 |
|---|---|
| 使用者 | 用 Pi 改代码的组员；做 PR 评审的组员；课程验收时的助教或老师 |
| 使用场景 | ① 恢复上一次会话、准备接着干活之前；② 会话结束、准备写提交说明或发起 PR 之前；③ 模型改错内容需要立即撤回时 |
| 触发方式 | 状态行自动更新；`/sync` 打开一致性面板；`/undo` 或 `Ctrl+U` 回滚最近一次写入；`/refresh` 让模型重读有变化的文件 |
| 用户看到的结果 | 状态行显示"写入 N 文件 +X −Y · 已读变化 M"；`/sync` 面板分两个区列出已读变化与本会话写入；`/undo` 恢复上一次写入前的文件内容；`/refresh` 让模型基于新内容重新回答 |
| 交付范围 | 记录当前会话（含恢复前会话）中 `read` 过的文件指纹；记录当前运行中 `write`/`edit` 的写入明细；恢复会话时检测已读文件的变化并分类；按次回滚当前运行的写入；把变化的文件交给模型重读 |
| 不做的部分 | 不统计 `bash`/`powershell` 造成的修改；不跨会话回滚（快照只在本次运行内）；不做跨文件批量回滚；不修改系统提示与既有对话内容（`/refresh` 只是追加一条用户消息）；不提供重做；不生成 HTML 报告 |

### 4.2 交付内容与入口

| 部分 | 入口 | 触发时机 | 显示位置 | 依赖的接口 |
|---|---|---|---|---|
| 状态行 | 无（自动） | 每次 `read`/`write`/`edit` 工具结果返回、以及恢复会话完成检测后 | 底部状态栏 | `ctx.ui.setStatus` |
| 一致性面板 | `/sync` | 用户输入命令；恢复会话时自动弹一次 | 编辑器上方区域 | `ctx.ui.setWidget` |
| 按次回滚 | `/undo`、`Ctrl+U` | 用户输入命令或按键 | 面板区域显示结果 | `registerCommand`、`registerShortcut` |
| 重读变化文件 | 自动提醒（默认开启） | 恢复会话后、以及每轮对话开始前，检测到已读变化且模型尚未重读时 | 会话中出现一条重读提醒，模型据此重新 `read` | `before_agent_start` 返回 `message` |
| 重读变化文件 | 确认框（默认开启） | 恢复会话时检测到已读变化 | 弹出确认框「有 N 个已读文件在磁盘上发生了变化，是否让模型重新读取？」 | `ctx.ui.confirm`、`sendUserMessage` |
| 重读变化文件 | `/refresh`、`F5` | 用户输入命令或按键 | 会话中追加一条用户消息，模型重新读取并回答 | `registerCommand`、`registerShortcut`、`sendUserMessage` |
| 桌面面板（可选） | 启动 Pi 的 TUI 时由扩展自动拉起（首个 `session_start`）；也可手动运行 `tools/consistency-panel.ps1`；`PI_CONSISTENCY_AUTOPANEL=0` 可关闭自动拉起 | 随 Pi 常驻，500 ms 刷新 | 屏幕右侧约 480×600 的 Edge 应用小窗：渐变配色、猫脸动画、一致性进度条、可折叠会话树、动效按钮、明暗主题 | 扩展 `spawn` 启动器、`bridge.ts` 写状态 JSON、读命令 JSON；面板服务只监听 `127.0.0.1:17321` |

交互原则：用户不记住任何命令也能用——恢复会话时由确认框询问（一键决定），平时由每轮对话前的自动检查把重读提醒交给模型；`/refresh` 与 `F5` 保留为手动入口。命令均为无参数形式；`/undo` 支持连续执行，每次回滚一步。

### 4.3 数据模型

**`ReadFingerprint` 读指纹**（每次 `read` 成功后记录一条，写入会话自定义条目，跨会话保留）：

| 字段 | 类型 | 说明 |
|---|---|---|
| `path` | string | 相对 `ctx.cwd` 的正斜杠路径 |
| `hash` | string | 文件内容 sha256（读取成功后立即计算） |
| `size` | number | 字节数 |
| `at` | number | 读取时间戳 |
| `toolCallId` | string | 对应的工具调用 id，用于定位历史记录 |

**`ChangeRecord` 写入记录**（本次运行内，按路径合并）：

| 字段 | 类型 | 说明 |
|---|---|---|
| `path` | string | 相对 `ctx.cwd` 的正斜杠路径 |
| `tool` | `"write"` \| `"edit"` | 最近一次写入使用的工具 |
| `calls` | number | 调用次数 |
| `replacements` | number | `edit` 的替换处数，`write` 记为 0 |
| `failures` | number | `isError` 次数 |
| `added` / `removed` | number | 由写入前后内容算出的增删行数 |
| `lastAt` | number | 最近一次时间戳 |

**`SnapshotEntry` 写入快照**（本次运行内的栈，每次放行写工具前压入）：

| 字段 | 类型 | 说明 |
|---|---|---|
| `path` | string | 文件路径 |
| `before` | string \| null | 写入前内容，`null` 表示写入前文件不存在 |
| `after` | string \| null | 写入后内容，用于回滚前的一致性比较 |
| `at` | number | 时间戳 |

**`DriftItem` 变化分类**（恢复会话时对每条读指纹计算）：

| 分类 | 判定条件 | 面板文案 |
|---|---|---|
| `read-changed` | 文件存在且 hash 不同 | 已读变化 |
| `read-deleted` | 文件不存在 | 已读文件已删除 |
| `read-unchanged` | hash 相同 | 不显示（只计入"未变化"数量） |

### 4.4 输出格式

状态行（无内容时显示 0）：

```text
写入 2 文件 +6 −1 · 已读变化 2
```

`/sync` 面板（两个分区）：

```text
会话一致性（基线 1e0fe20）

已读变化（2 个文件，共读过 3 个）
  demo/handoff.txt                  已读变化        读取于 11:42，磁盘已修改
  demo/notes.md                     已读文件已删除  读取于 11:38

本会话写入（2 个文件，write/edit 共 5 次调用，失败 1 次）
  demo.txt                          edit   3 次    +4 −2
  src/agent-loop.ts                 edit   2 次    +2 −1  失败 1 次
```

两个分区标题里数字的口径（本节所有示例按此口径给出）：

| 位置 | 含义 |
|---|---|
| `已读变化（N 个文件，共读过 M 个）` 的 N | 本分区列出**有变化**的文件数，含"已读文件已删除"，不含未变化的文件 |
| 同上的 M | 本会话**读过**的文件总数，含未变化的文件；未变化的文件不列出，但计入 M |
| 状态行 `已读变化 K` | 与 N 相同（有变化的文件数） |
| `本会话写入（N 个文件，write/edit 共 C 次调用，失败 F 次）` | N 是写入过的文件数，C 是这些文件上 write/edit 的调用次数总和，F 是其中失败的次数 |
| 写入行 `+X −Y` | 该文件所有写入的增删行数累计，与 `git diff --stat` 口径一致 |

行内三列（路径 / 结论标签 / 详情）之间至少保留一个空格；路径列宽 34 个字符位、标签列宽 16 个字符位（中文按 2 位计），超出后按 4.4 的路径截断规则处理。示例中"已读变化"与"已读文件已删除"两种标签都要给出读取时间。

无内容时（新会话、未读未写）：

```text
会话一致性：本会话没有读取或写入文件。
```

`/undo` 执行后：

```text
已回滚 demo.txt（+4 −2），本会话剩余可回滚 1 步。
```

无可回滚内容时：

```text
本会话没有可回滚的写入记录。
```

回滚冲突时（文件在会话外被改动）：

```text
demo.txt 在本次写入后被外部修改（当前 hash 与快照不一致）。确认要覆盖回滚吗？
```

`/refresh` 执行后：

```text
已让模型重新读取 1 个变化文件：demo/handoff.txt。
```

### 4.5 触发与生命周期

```mermaid
flowchart LR
  R["tool_result: read"] --> L1["ledger: 记录读指纹<br/>appendEntry 持久化"]
  WC["tool_call: write/edit"] --> S["ledger: 保存写入前内容<br/>压入快照栈"]
  WR["tool_result: write/edit"] --> L2["ledger: 合并写入记录<br/>detect: 计算 +X −Y"]
  SS["session_start"] --> Q{"会话条目里是否恢复出读指纹"}
  Q -->|是| C["detect: 读指纹与磁盘比对<br/>分类 read-changed / read-deleted"]
  Q -->|否| Z["ledger: 清空内存记录"]
  C --> P["panel: 状态行 + /sync 面板"]
  L2 --> P
  UD["/undo"] --> RS["ledger: 弹栈并恢复文件"]
  RS --> P
```

会话边界规则：

| 事件 | `reason` | 处理 |
|---|---|---|
| 首次启动 | `startup` | 读指纹从会话条目恢复（新会话为空）；写入记录与快照栈为空 |
| `-c` 恢复上一次会话 | `startup` | 读指纹从会话条目恢复；**恢复出的读指纹非空时立即执行一次变化检测并弹出面板** |
| `/resume` 切到另一会话 | `resume` | 同上：恢复读指纹后立即检测 |
| 重新加载 | `reload` | 保留内存状态，重新检测一次 |
| 分叉会话 | `fork` | 继承读指纹，清空写入记录与快照栈 |
| 新建会话 | `new` | 清空读指纹索引、写入记录与快照栈 |

注意两点实现事实（实测得出，见 5.3 节）：

1. `-c` 恢复会话时，coding-agent 传给扩展的 `reason` 仍是 `startup`（`resume` 只在 `/resume` 切换会话时出现）。因此"是否恢复了历史会话"不能用 `reason` 判断，改为判断**从会话条目里恢复出的读指纹是否非空**：非空就说明这是恢复出来的历史，立即检测并提示。
2. 拒绝回滚时不能把快照重新入栈：`/undo` 是"先看栈顶、确认后再弹栈"，确认框选择"不覆盖"时快照本来还在栈里，再放回会让可回滚步数虚增一步。

`/compact` 只压缩上下文消息，不影响上述记录。

## 5. 实现思路

### 5.1 实现形式与理由

采用**项目级扩展**实现，不改 `packages/**`：

1. 所需能力在扩展接口中都已提供（依据 `packages/coding-agent/src/core/extensions/types.ts`）：
   - `pi.on("tool_call")`：读取工具入参，可 `block` 或原地修改 `event.input`；
   - `pi.on("tool_result")`：拿到 `toolName`、`input`、`isError`；
   - `pi.on("session_start")`：拿到 `reason: "startup" | "reload" | "new" | "resume" | "fork"`；注意 `-c` 恢复给的是 `startup`，判断"是否恢复"要看 `getEntries()` 里恢复出的读指纹是否非空；
   - `pi.appendEntry(customType, data)` 与 `ctx.sessionManager.getEntries()`：把读指纹写进会话并在恢复后读回；
   - `pi.registerCommand` / `pi.registerShortcut(Key.ctrl("u"), ...)`：注册命令与快捷键；
   - `ctx.ui.setStatus` / `setWidget` / `confirm` / `notify`：状态行、面板、冲突确认、提示；
   - `pi.sendUserMessage`：`/refresh` 时追加一条用户消息让模型重读。
2. 扩展放在 `.pi/extensions/session-consistency/index.ts`，加载器支持"子目录 + index.ts"（`src/core/extensions/loader.ts` 的 `resolveExtensionEntries`），无需重新构建仓库。
3. 不触碰核心代码，课程版本升级时按上述七个入口做一次兼容性检查即可。

### 5.2 目录与模块

```text
.pi/extensions/session-consistency/
  index.ts      # 入口：注册命令与快捷键、订阅事件、串联各模块
  ledger.ts     # 记录：读指纹、写入记录、快照栈、会话边界处理
  detect.ts     # 检测：哈希计算、变化分类、增删行数统计
  panel.ts      # 呈现：状态行文本、/sync 面板、结果文案、截断与排序
  refresh.ts    # 闭环：/refresh 找出变化文件并让模型重读
  test/         # 单元测试与集成测试（node:test + tsx）
  README.md     # 使用说明与验收记录
```

| 模块 | 职责 | 对外函数（约定） |
|---|---|---|
| `ledger.ts` | 维护三类数据，处理会话边界，提供回滚栈操作 | `recordRead`, `recordWrite`, `pushSnapshot`, `popSnapshot`, `resetForSession`, `snapshotOf` |
| `detect.ts` | 计算指纹与差异，输出分类结果 | `fingerprintFile`, `diffStat`, `classifyDrift` |
| `panel.ts` | 把数据渲染成状态行与面板文本 | `renderStatus`, `renderPanel`, `renderUndoResult`, `truncatePath` |
| `refresh.ts` | 组装重读请求 | `buildRefreshMessage`, `pickDriftTargets` |

### 5.3 事件与接口映射

| 事件 / 接口 | 用途 | 源码位置 |
|---|---|---|
| `tool_call`（`write`/`edit`） | 写入前保存 `before` 内容并压栈；可选：弹确认框 | `types.ts` 的 `WriteToolCallEvent`、`EditToolCallEvent` |
| `tool_result`（`read`） | 计算文件指纹并 `appendEntry("consistency/read", fp)` | `types.ts` 的 `ReadToolResultEvent`；`read.ts` 的 `readSchema.path` |
| `tool_result`（`write`/`edit`） | 合并写入记录、计算 `+X −Y`、刷新状态行 | `types.ts` 的 `ToolResultEventBase`（`isError`） |
| `session_start` | 恢复读指纹后按"是否有恢复出的读指纹"决定是否检测（`-c` 的 `reason` 是 `startup`，不能只看 `reason`）；检测到变化时弹确认框，一键决定是否重读 | `types.ts` 的 `SessionStartEvent.reason` |
| `before_agent_start` | 每轮对话开始前重新检测；有未重读的已读变化时返回一条 `message`（`customType: "consistency/drift"`）把重读提醒交给模型，用户无需输入命令 | `types.ts` 的 `BeforeAgentStartEventResult.message` |
| `ctx.sessionManager.getEntries()` | 读回历史读指纹 | `types.ts` 第 320 行 |
| `pi.appendEntry` | 写入读指纹 | `types.ts` 第 1406 行 |
| `ctx.ui.setStatus` / `setWidget` | 状态行与面板 | `types.ts` 的 `ExtensionUIContext` |
| `pi.sendUserMessage` | `/refresh` 追加用户消息 | `types.ts` 第 1403 行 |

数据来源对照：`write` 入参 `{ path, content }`（`src/core/tools/write.ts`）、`edit` 入参 `{ path, edits: [{ oldText, newText }] }`（`src/core/tools/edit.ts`）、`read` 入参 `{ path, offset?, limit? }`（`src/core/tools/read.ts`）。

### 5.4 关键决策

| 决策 | 结论 | 理由 |
|---|---|---|
| 读指纹是否持久化 | 持久化到会话条目 | 恢复会话后要能判断"读过之后变了没有"，只有会话文件能跨进程带过去 |
| 写入记录是否持久化 | 只在本次运行内保留 | 回滚依赖写入前内容，快照体积大；跨会话回滚会让"哪次会话改的"更难解释，超出本次范围 |
| 快照体积上限 | 单文件 2 MB，超出则该条标为不可回滚 | 避免长会话内存膨胀；面板显式标注 |
| 变化检测时机 | 恢复出读指纹时（含 `-c` 的 `startup`、`resume`、`fork`）自动执行一次，`/sync` 随时复查 | 自动保证恢复时能看见，手动保证随时可查 |
| 面板是否自动弹出 | 检测到变化时自动弹出一次，无变化只更新状态行 | 避免每次启动都打扰 |
| `/refresh` 的实现 | 追加一条用户消息，让模型自行重读 | 不修改系统提示与历史消息，行为可预期，失败也只是普通对话 |
| 用户需要记命令吗 | 不需要：恢复时用确认框询问，平时由 `before_agent_start` 自动注入重读提醒；`/refresh` 与 `F5` 作为手动入口保留 | 作业要求里"方便与用户交互"落到实现：命令是兜底，不是唯一路径 |
| 自动提醒的重复控制 | 刚通过 `/refresh`、`F5` 或确认框发送过重读请求的下一轮不再注入 | 避免同一轮里出现两条相同的重读要求，防止模型重复读文件 |
| 外部面板的通信方式 | 扩展与面板之间用 `%TEMP%` 下两个 JSON 文件（状态 + 命令）轮询；网页面板由 `tools/panel-server.mjs` 提供，只监听 `127.0.0.1` 的回环端口 | 面板是可选演示组件，不增加扩展运行时的网络面；不设 `PI_CONSISTENCY_BRIDGE=1` 时桥接完全关闭 |

### 5.5 风险与降级

| 项目 | 说明 | 应对 |
|---|---|---|
| `appendEntry` 条目的读回 | 需要确认恢复后 `getEntries()` 能取出自定义条目 | 先做 20 行最小验证；不可用时降级为项目内 `.pi/consistency/<session>.json` 旁路文件 |
| `sendUserMessage` 行为 | 不是所有模式都支持，非 TUI 模式可能无 UI | `/refresh` 在 `-p` 模式下不可用，命令里直接提示"当前模式不支持" |
| 大文件与二进制文件 | `read` 可能读取图片或超大文本 | 只对文本、且大小 ≤ 2 MB 的文件计算指纹；图片记录为"跳过指纹" |
| 会话外改动导致的回滚冲突 | 文件在写入后被手工改过 | 回滚前比较当前内容与快照的 `after`，不一致时用 `ctx.ui.confirm` 让用户确认 |
| 统计口径与 `git` 差异 | `+X −Y` 由内容差异算出，与 `git diff` 的 hunks 口径可能略有差别 | 验收时用同一文件、同一提交对照 `git diff --stat` 的行数 |
| 扩展接口变更 | 升级课程版本后事件或命令接口可能变化 | 只依赖第 5.3 节七个入口，升级后先跑单元与集成测试 |
| `Ctrl+U` 与内置快捷键冲突 | `ctrl+u` 是 Pi 内置的 `app.tree.filter.userOnly`，本扩展会接管它并打印 shortcut conflict 提示 | 保留需求要求的 `Ctrl+U`，在 README 与 PR 中说明冲突与替代方式（`/undo` 命令或改键位），不静默覆盖 |

## 6. 验收条件

| 编号 | 覆盖类型 | 操作或输入 | 预期结果 |
|---|---|---|---|
| A1 | 正常使用（读侧 + 写侧） | ① 会话 A 中让 Pi 读取 `handoff.txt`，退出；② 修改 `handoff.txt` 内容；③ `-c` 恢复会话 | 恢复后**无需手动 `/sync`**：状态行出现"已读变化 1"，面板自动弹出并列出 `handoff.txt` 与读取时间，同时弹出确认框询问是否重读；选"是"后模型重新读取并按新内容回答（等价于 `/refresh`），状态行回到"已读变化 0" |
| A2 | 正常使用（写侧回滚） | 会话中让 Pi 用 `edit` 改 `demo.txt` 两次、`write` 新建 `note.md` 一次，然后依次执行 `/sync`、`/undo`、`/undo`、`/undo`、`/undo` | `/sync` 面板两行，`+X −Y` 与 `git diff --stat` 一致；本会话共三次可回滚写入，按后进先出依次撤销：第 1 次 `/undo` 删除 `note.md`，第 2 次撤销 `demo.txt` 的第二次编辑，第 3 次撤销第一次编辑（此时两个文件都回到会话开始时状态）；第 4 次 `/undo` 输出"本会话没有可回滚的写入记录。" |
| A3 | 边界情况 | ① 新会话不改文件直接 `/sync`；② 已读文件在恢复前被删除；③ 同一文件连续 `edit` 三次后 `/sync`；④ 文件在写入后被外部修改，再执行 `/undo` | ① 输出"本会话没有读取或写入文件。"；② 分类为"已读文件已删除"；③ 该文件只占一行、次数为 3；④ 弹出确认框提示 hash 不一致，拒绝时不改动文件 |
| A4 | 已有功能回归 | 装好扩展后执行 `/export`、`/session`、`node .\packages\coding-agent\dist\cli.js --version`、`node .\packages\coding-agent\dist\cli.js -p "只回答两个字：正常"`；再执行一次 `/undo` 后用 `git diff` 对照 | `/export` 仍生成会话文件、`/session` 仍显示会话信息、`--version` 输出 `0.86.1`、`-p` 仍返回回复；`/undo` 后该文件与写入前一致，`git diff` 中不再出现该文件差异；禁用扩展目录后原有命令行为不变 |

## 7. 交付物

1. 本文档（需求分析）。
2. 四条任务 Issue 与看板拆分（见《小组分工文档》）。
3. 扩展实现：`.pi/extensions/session-consistency/`（入口、记录、检测、面板、重读、测试、说明）。
4. 验收记录：第 6 节 A1–A4 的实际执行结果与截图，含原版终端对照截图（恢复会话时无提示的画面）。

## 8. 演示步骤

按下列顺序操作，可完整展示交付内容，所有输出都来自本机实测：

1. 在演示仓库启动 `node .\packages\coding-agent\dist\cli.js`，状态行显示 `写入 0 文件 +0 −0 · 已读变化 0`。
2. 让 Pi 读取 `handoff.txt`，再让它改 `demo.txt`：状态行变为 `写入 1 文件 +X −Y · 已读变化 0`。
3. 输入 `/sync`：面板显示"本会话写入"一行；执行 `git diff --stat` 对照行数。
4. 输入 `/undo`：`demo.txt` 回到会话开始时内容，`git diff` 中该文件消失，状态行写入计数归零。
5. 退出会话，手工把 `handoff.txt` 里的命令改掉，再 `-c` 恢复：状态行出现 `已读变化 1`，面板自动弹出并列出 `handoff.txt`。
6. 输入 `/refresh`：模型重新读取 `handoff.txt`，在回复中给出修改后的新命令。
7. 对照原版：在同样的场景下关闭扩展目录（`git stash` 或重命名 `.pi/extensions/session-consistency`）重复第 1、5 步，恢复后既无状态行提示也无面板，用于说明原版行为。

## 9. 与实践课2、5、7 的关系

| 关联 | 说明 |
|---|---|
| 实践课2 | 使用同一小组组织仓库、同一基线提交 `1e0fe20` |
| 实践课5 | 问题一的来源：`-c` 恢复会话后凭历史消息作答，本次把"历史内容是否过期"补上检查 |
| 实践课7 | 本文档的四条验收条件是实践课7 任务拆分的依据，任务 Issue 与看板由组长创建 |
| 实践课8 | 扩展模块与验收记录可直接复用，后续可加"重做""跨会话回滚"等能力 |

## 10. 追加需求：上下文管理（/ctx）

### 10.1 问题与场景

在终端里使用 Pi 时，上下文管理有两个直接的不便：

1. 同一个项目的会话会越来越多，但终端里只有 `/resume` 的列表，看不到会话里聊了什么、读写过哪些文件，想找"上次修改配置的那次对话"只能逐个打开翻找。
2. 会话文件按工作目录存放在 `~/.pi/agent/sessions/<项目目录>/` 下，换一个项目就要退出、`cd`、重新启动；项目 A 里聊过的结论和改过的文件，在项目 B 里完全看不到，只能手工复制粘贴。

统一的入口是把"定位会话、跨项目切换、带走上下文"做成同一个 `/ctx` 命令，和已有的读指纹、写入记录共用一份状态。

### 10.2 功能与入口

| 命令 | 作用 |
|---|---|
| `/ctx` | 打开/关闭上下文面板：当前会话名、项目路径、读取/写入/变化/可回滚数量、本项目最近 5 个会话、可用上下文包、命令提示 |
| `/ctx sessions` | 列出本项目会话（名称或首条消息、修改时间、消息数），标记 `[当前]`，选择后切换 |
| `/ctx all` | 列出所有项目的会话，标签带项目目录名；切换后工作目录跟随目标会话 |
| `/ctx search <关键字>` | 在所有项目的会话消息里搜索，结果带匹配片段，选中后切换 |
| `/ctx name <标题>` | 给当前会话命名，列表与 Pi 自带会话选择器都优先显示这个名字 |
| `/ctx export [名称]` | 把当前会话导出为上下文包，不带名称时弹出输入框 |
| `/ctx import [名称]` | 选择或按名称导入上下文包，作为背景消息注入当前会话 |
| `/ctx help` | 用法提示 |

### 10.3 数据与边界

- 上下文包是一个 JSON 文件，默认保存在 `~/.pi/agent/context-bundles/`，文件名由名称生成（非法字符替换为 `-`），同名包覆盖更新。`PI_CONTEXT_BUNDLE_DIR` 可改目录。
- 上下文包字段：`version`、`name`、`exportedAt`、`source`（来源项目路径、会话 id 与名称、Git 分支与提交）、`conversation`（最近 24 轮用户/助手文本与助手工具调用摘要，单条最多 700 字）、`readFiles`（当时读取过的文件路径去重排序）、`writes`（写入记录聚合：路径、工具、次数、增删行数）、可选的 `compactionSummary` 与 `note`。
- 导入时发送一条 `customType` 为 `consistency/handoff` 的自定义消息，参与后续 LLM 上下文但不主动触发回答；消息开头明确说明包里的路径属于来源项目，操作当前项目文件前必须重新读取磁盘。
- 会话搜索使用 Pi 的 `SessionManager.list`、`listAll`；`listAll` 只读取会话文件中用户和助手的文本。会话切换调用 `ctx.switchSession`，由 Pi 按目标会话的 cwd 重建运行时，因此扩展的读指纹会在 `session_start` 时按新会话条目重新加载。
- 只有交互式 TUI 中进行会话选择和输入弹窗；`print`、`json`、`rpc` 模式下 `/ctx sessions`、`/ctx all` 只给出提示，不执行切换。
- 扩展放在项目级 `.pi/extensions/session-consistency`；要在别的项目里使用，需要把该目录复制到目标项目的 `.pi/extensions/` 或全局 `~/.pi/agent/extensions/`（同一个项目不要两份并存，以免命令被重复注册）。上下文包在用户目录，换项目可继续导入。
- 桌面小面板（`tools/panel-server.mjs`）新增可折叠的“上下文管理”卡片，把命名、会话切换、搜索、导出、导入做成按钮和输入框，不使用终端命令。扩展在状态 JSON 中增加 `context` 字段（当前会话、可切换会话、上下文包、搜索结果），每轮结束、会话开始以及命名/导出/导入后刷新；面板按钮写带 `payload` 的命令（`rename`、`switch-session`、`search`、`export`、`import`），扩展通过 `pi.sendUserMessage("/ctx ...", { expandPromptTemplates: true })` 复用同一套 `/ctx` 命令与校验。会话切换前校验路径存在于当前会话列表中；面板服务只监听 `127.0.0.1:17321`，命令参数限制为三个字符串字段（`path`、`name`、`keyword`）且截断长度。

### 10.4 验收条件

1. `/ctx` 能显示当前会话概况、本项目最近会话与已有上下文包；再输入一次关闭面板。
2. `/ctx name` 给会话命名后，`/ctx sessions` 的列表显示该名称，当前会话带 `[当前]`。
3. `/ctx sessions`、`/ctx search` 能选中并切换本项目的另一个会话；`/ctx all` 能切换到另一个项目的会话，切换后 `/ctx` 面板显示的项目路径随之改变。
4. `/ctx export 名称` 在 `~/.pi/agent/context-bundles/` 生成 JSON 文件；把扩展复制到另一个项目启动 Pi 后，`/ctx import 名称` 能把该上下文注入当前会话，下一轮提问时模型能基于其中的历史对话回答。
5. 自动化测试 `context.test.ts` 与 `bridge.test.ts` 覆盖以上路径及面板桥的上下文档与带参数命令，全套测试 68 项全部通过。
6. 面板按钮执行与终端命令等价：命名后标题更新，点击会话/搜索结果可切换，导出后包出现在列表，点击包可导入。
