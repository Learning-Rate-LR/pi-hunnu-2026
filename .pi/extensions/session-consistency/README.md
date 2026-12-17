# session-consistency

会话一致性扩展：记录会话内的文件读写，恢复会话时检查"读过的文件是否已经变化"，并按次回滚本会话的写入；同时提供上下文管理命令 `/ctx`，用于定位同一项目的会话、跨项目切换会话，以及导出/导入上下文包。

需求与验收条件见小组仓库 `docs/06-feature-proposal.md`。本文件说明记录、回滚、检测、面板、重读与上下文管理。

## 启用方式

扩展位于项目目录 `.pi/extensions/session-consistency/index.ts`，在该项目里启动 Pi 即自动加载，无需构建、无需安装：

```powershell
node .\packages\coding-agent\dist\cli.js
```

启动信息中的 `[Extensions]` 出现 `session-consistency:dist` 即表示加载成功。

## 一键检查与演示脚本

仓库 `tools` 目录提供一组用于演示和快速复现的脚本，均从仓库根目录执行：

| 脚本 | 作用 |
|---|---|
| `node tools\verify-all.mjs` | 一键检查关键文件、68 项自动化测试与桌面小面板服务接口 |
| `tools\prepare-demo.ps1` | 重置 `demo-consistency` 下的四个演示文件，删除临时文件 |
| `tools\run-demo.ps1` | 检查构建产物与 `DEEPSEEK_API_KEY`，在仓库根目录启动 Pi；传入 `-c` 时恢复上一次会话 |
| `tools\prepare-other-project.ps1` | 在仓库旁边创建 `pi-context-other-project`，复制扩展并写入演示文件 |
| `tools\run-other-project.ps1` | 在第二个项目目录启动 Pi，用于跨项目上下文演示 |

`tools\run-demo.ps1` 与 `tools\run-other-project.ps1` 不在脚本里保存密钥，启动前在当前 PowerShell 窗口设置 `DEEPSEEK_API_KEY` 即可。完整的从零拉取、构建、自动检查与逐条录制步骤见 `docs\08-demo-video.md`。

## 命令与入口

| 入口 | 作用 |
|---|---|
| `/sync` | 打开或关闭一致性面板：上半区是已读文件的变化，下半区是本会话的写入记录 |
| `/refresh` | 重新检测磁盘，并追加一条用户消息让模型重读有变化的已读文件 |
| `F5` | 与 `/refresh` 相同 |
| `/undo` | 回滚本会话最近一次 `write`/`edit`，可连续执行 |
| `Ctrl+U` | 与 `/undo` 相同 |
| 自动提醒 | 恢复会话后每轮对话前自动检查；有已读变化时把重读提醒交给模型，无需输入任何命令 |
| `/ctx` | 打开/关闭上下文管理面板：当前会话概况、本项目最近会话、可用上下文包 |
| `/ctx sessions` | 列出本项目的会话，选择后切换 |
| `/ctx all` | 列出所有项目的会话（带项目名），选择后切换，切换后工作目录跟随该会话 |
| `/ctx search <关键字>` | 在所有项目会话的对话内容中搜索，显示匹配片段，选择后切换 |
| `/ctx name <标题>` | 给当前会话命名，便于在会话列表里定位 |
| `/ctx export [名称]` | 把当前会话导出为上下文包（保存到 `~\.pi\agent\context-bundles\`） |
| `/ctx import [名称]` | 选择或按名称导入上下文包，作为背景上下文注入当前会话 |
| `/ctx help` | 显示 `/ctx` 的用法 |

状态行常驻显示 `写入 N 文件 +X −Y · 已读变化 M`，随每次工具结果刷新。

恢复会话时如果检测到已读文件发生变化，会弹出确认框「有 N 个已读文件在磁盘上发生了变化，是否让模型重新读取？」；选「是」等价于执行 `/refresh`，选「否」只保留提示与面板。之后每轮对话开始前还会再检查一次：仍有未重读的变化时，扩展会把一条重读提醒交给模型，模型会自行调用 `read` 读取最新内容；刚通过 `/refresh`、`F5` 或确认框发送过请求的下一轮不会重复提醒。

`Ctrl+U` 原本是 Pi 内置的 `app.tree.filter.userOnly`（会话树里只看用户消息）。需求文档要求用这个键，所以本扩展会接管它；启动时终端会打印一条 shortcut conflict 提示，属于预期行为。需要保留原内置功能时，改用 `/undo` 命令，或在 `.pi/config.json` 里改键位后再启动。`F5` 未被 Pi 内置快捷键占用。

## 上下文管理（/ctx）

Pi 默认的会话是按工作目录存放的，终端里要换项目只能退出、`cd`、重新启动，且不同项目的对话内容互相看不到。`/ctx` 在一致性功能之上补了三件事。

### 定位同一项目的会话

- `/ctx`：在输入框上方显示上下文面板，内容包括当前会话名、项目路径、已读/写入/变化/可回滚数量、本项目最近 5 个会话（当前会话标 `[当前]`）以及可用上下文包；再执行一次 `/ctx` 关闭。
- `/ctx name <标题>`：给当前会话命名。会话列表和 Pi 的 `/resume` 里会优先显示这个名字。
- `/ctx sessions`：列出本项目所有会话（按最近活动时间倒序，显示名称/首条消息、时间、消息数），选择一个就切换过去；选择框里会标出当前会话。
- `/ctx search <关键字>`：在本项目和其他项目的会话消息中搜索，结果里带匹配片段；选中后直接切换。

### 跨项目切换与上下文包

- `/ctx all`：列出所有项目的会话（标签里带项目目录名），选择后切换。Pi 的 `switchSession` 会按目标会话自己的 cwd 重新建立运行时，因此切换后工具操作、读写的基线都落在目标项目里。
- `/ctx export [名称]`：把当前会话导出为上下文包。内容包括来源项目路径、会话名、来源 Git 分支与提交、最近 24 轮用户/助手对话（含工具调用摘要，单条最多 700 字）、之前读取过的文件路径、本会话写入记录、最近一次压缩摘要。不写名称时会弹出输入框给出默认名称；同名包会覆盖更新。
- `/ctx import [名称]`：把上下文包注入当前会话。不写名称时弹出选择框；注入的是一条 `consistency/handoff` 类型的自定义消息，会进入后续轮次的 LLM 上下文，并在终端里显示为一段交接内容。内容里注明"路径属于来源项目"，避免模型误把旧项目的文件状态当成当前项目。
- 上下文包默认保存在 `~\.pi\agent\context-bundles\`（`PI_CONTEXT_BUNDLE_DIR` 可改），一个包一个 JSON 文件。因此在另一个项目里启动 Pi（同样加载本扩展）即可 `/ctx import` 导入之前导出的上下文。

### 换一个项目环境时要怎么做

扩展目前放在本仓库的 `.pi/extensions/session-consistency`，只对这个项目生效。要在别的项目里使用：

- 把整个 `session-consistency` 目录复制到目标项目的 `.pi/extensions/session-consistency`，然后在那个项目目录启动 Pi；或
- 复制到 `~/.pi/agent/extensions/session-consistency`（全局，所有项目生效）。注意同一个项目里不要同时存在项目级和全局两份，否则命令会被注册两次（`/ctx:1` 之类）。

上下文包目录是用户级的，换项目后依然能 `/ctx import` 之前的包。切换会话、导入包都不会改动当前项目的文件；`/ctx all` 切换后请用 `/ctx` 或状态行确认当前工作目录。



## 桌面面板（可选）

扩展可以把当前状态写到临时文件，由一个常驻屏幕右侧的小窗口实时显示。面板是网页版（Edge 应用窗口），窗口约 480×600（窄屏自动换行、按钮收成三列小按钮）；渐变配色、猫脸动画、一致性进度条、可折叠的会话活动树（新的读写会自动展开并滑入）、悬停/点击动效的按钮、明暗主题切换。窗口上的三个按钮：撤销一步、重读变化、切换面板。

面板下方还有一个可折叠的“上下文管理”卡片，把 `/ctx` 的常用操作搬到了小窗口里，不需要在终端输入命令：

- 顶部显示当前会话 id 与标题，右侧 × 个上下文包；卡片标题可点击折叠/展开。
- 会话名称输入框 + “命名”：按回车或点按钮，等价于 `/ctx name <标题>`。
- 会话列表（点击切换）：第一行是当前会话（标“当前”），后面是本项目最近会话与其他项目最近会话；点击某一行等价于执行 `/ctx switch <会话文件路径>`，由扩展校验路径后再切换。
- 搜索框 + “搜索”：输入关键字回车或点按钮，在所有项目的会话消息中搜索，结果显示在下方并带匹配片段；点击结果切换会话。清空关键字再搜索可收起结果。
- 导出输入框 + “导出”：填写上下文包名称（留空自动命名），等价于 `/ctx export <名称>`；导出后包出现在下方。
- 上下文包列表（点击导入）：点击某个包等价于 `/ctx import <名称>`，注入到当前会话。
- 上下文卡片的数据和操作都来自扩展的桥接状态：扩展把当前会话、可切换会话、上下文包与搜索结果写进状态 JSON 的 `context` 字段；面板按钮写带 `payload` 的命令（`rename`、`switch-session`、`search`、`export`、`import`），扩展通过 `/ctx` 命令处理，因此 TUI 里的提示、会话切换和上下文注入行为与手工输入命令一致。

启用方式：在项目里正常启动 Pi 的交互界面（`node .\packages\coding-agent\dist\cli.js`），扩展在第一次 `session_start` 时会自动设置桥接、拉起面板服务并打开右侧小面板，**不需要手动运行任何脚本**。若不想自动打开，启动前设置环境变量 `PI_CONSISTENCY_AUTOPANEL=0`；也可以手动运行启动器：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\consistency-panel.ps1
```

启动器会拉起 `tools/panel-server.mjs`（只监听 `127.0.0.1:17321`，可用 `PI_CONSISTENCY_PANEL_PORT` 改端口），再用 Edge 的应用模式打开 `http://127.0.0.1:17321`；面板窗口已经存在时不会重复开窗。桥接细节：扩展每 400 毫秒读一次命令文件，页面每 500 毫秒轮询状态文件；两个文件都在 `%TEMP%` 下（`pi-session-consistency-state.json` 与 `pi-session-consistency-cmd.json`）。如果更新了面板代码而小窗口还是旧界面，关闭该小窗口并重新启动 Pi（或结束占用 17321 端口的 `node` 进程后重跑启动器），面板服务会重新提供新版页面。

## 会话边界

`session_start` 的 `reason` 与处理方式（对应需求文档 4.5 节）：

| `reason` | 场景 | 处理 |
|---|---|---|
| `startup` | 首次启动 | 从会话条目恢复读指纹（新会话为空），不检测 |
| `startup` | `-c` 恢复上一次会话 | 恢复读指纹；恢复出的读指纹非空时立即检测、提示并弹面板（`-c` 不会传 `resume`） |
| `resume` | `/resume` 切到另一会话 | 恢复该会话的读指纹，写入记录与快照清空，立即检测 |
| `reload` | `/reload` 同进程重载 | **保留**内存里的写入记录与快照，重新比对一次磁盘 |
| `fork` | 分叉会话 | 继承读指纹，写入记录与快照清空，立即检测 |
| `new` | 新建会话 | 清空读指纹、写入记录、快照与面板 |

重新 `read` 一个此前标记为"已读变化"的文件后，该文件的旧结论立即作废，状态行随之刷新，不需要手动 `/sync`。

## 重读变化文件

在 TUI 中输入 `/refresh`。扩展会先重新检查所有已读文件，再把 `read-changed` 和
`read-deleted` 组装成一条用户消息交给模型。模型会重新读取仍然存在的文件，并基于最新内容回答。

如果没有变化文件，会提示"没有需要重新读取的变化文件"。`/refresh` 只在交互式 TUI
中可用；`print`、`json` 和 `rpc` 模式会提示"当前模式不支持"。

```text
已让模型重新读取 1 个变化文件：handoff.txt。
```

## 记录与回滚

### 记录什么

| 数据 | 触发 | 存放位置 | 生命周期 |
|---|---|---|---|
| `ReadFingerprint` 读指纹（路径、sha256、字节数、时间、工具调用 id） | `read` 工具成功后 | 会话自定义条目 `consistency/read` | 跨会话保留，用于恢复后检测 |
| `WriteFact` 单次写入事实（路径、工具、替换处数、是否失败、增删行数） | `write`/`edit` 工具结果返回后 | 进程内存 | 本次运行 |
| `SnapshotEntry` 写入快照（写入前内容、写入后内容） | `write`/`edit` 工具执行前 | 进程内存（栈） | 本次运行 |

按路径聚合 `WriteFact` 得到面板里的 `ChangeRecord`；`SnapshotEntry` 与 `WriteFact` 通过 `factId` 关联，回滚时两者一起出栈，统计随之扣减。

### 回滚的语义

1. 取快照栈顶（最近一次成功写入）。
2. 比较磁盘当前内容与快照的"写入后内容"：不一致说明文件在会话外被改过，弹出确认框；拒绝则把快照放回，不做任何修改。
3. 一致则写回"写入前内容"；写入前文件不存在（新建文件）时删除该文件。
4. 回滚完成后刷新该路径的读指纹：文件内容已经是写回的版本，避免下一次检测把"自己造成的过期"重复报出。

### 已知边界

- 只有本次运行内发生的写入可以回滚；恢复会话后快照栈为空，面板会显示"本会话没有可回滚的写入记录。"
- 单文件超过 2 MB 或含二进制内容时不计算指纹，该文件不参与已读变化检测。
- 本会话自己写过的文件不参与"已读变化"提示，其变化体现在"本会话写入"分区；外部删除仍会提示。
- 面板中的 `+X −Y` 由写入前后内容做行级差异算出，与 `git diff --stat` 的口径在单文件、单次改动时一致。

## 检测规则

- 用文件原始字节计算 SHA-256，并记录字节数。上限为 2 MiB（2,097,152 字节，含边界）。超限、含 NUL 字节、无效 UTF-8 或读取失败时跳过指纹。
- 恢复会话或复查时，原路径不存在记为 `read-deleted`；指纹不同记为 `read-changed`；指纹相同记为 `read-unchanged`。原路径仍存在但当前无法取得指纹时，跳过该文件的分类；原读指纹保留供下次复查。
- 返回结果优先列出已修改和已删除的文件。变化组与未变化组各自按读取时间倒序排列。
- 行级统计将 CRLF 作为换行处理，末尾换行符本身不占一行。新建文件按内容计新增，写空按原内容计删除。大范围改动超出精确比较的计算量上限时，按每行出现次数估算，换序可能少计增删。

## 目录

```text
session-consistency/
  index.ts      # 入口：事件订阅、命令与快捷键、回滚流程
  ledger.ts     # 记录：读指纹、写入事实、快照栈、聚合与汇总
  detect.ts     # 检测：指纹、行级差异、变化分类（T2 已完成）
  panel.ts      # 呈现：状态行、面板、回滚结果与冲突文案（T3 已完成）
  refresh.ts    # 重读闭环：筛选变化文件并组装用户消息
  bridge.ts     # 外部面板桥：写状态 JSON、读命令 JSON
  context.ts    # 上下文管理：会话搜索、对话提取、上下文包构建与导入文案
  context-store.ts    # 上下文包存储（~/.pi/agent/context-bundles）
  context-commands.ts # /ctx 命令：命名、会话列表、跨项目切换、导出/导入、概览面板
  test/         # 单元测试（node:test + tsx）
```

仓库根目录的 `tools/consistency-panel.ps1`（启动器）与 `tools/panel-server.mjs`（网页面板与本地面板服务）是配套的桌面面板（可选）。

## 测试

一键检查脚本会依次运行关键文件检查、下方全部测试和面板接口检查：

```powershell
node tools\verify-all.mjs
```

单独运行扩展测试：

```powershell
node --import tsx --test .pi/extensions/session-consistency/test/ledger.test.ts .pi/extensions/session-consistency/test/session-start.test.ts .pi/extensions/session-consistency/test/session-boundaries.test.ts .pi/extensions/session-consistency/test/refresh.test.ts .pi/extensions/session-consistency/test/integration.test.ts .pi/extensions/session-consistency/test/ux.test.ts .pi/extensions/session-consistency/test/bridge.test.ts .pi/extensions/session-consistency/test/scenario-complex.test.ts .pi/extensions/session-consistency/test/scenario-multiline.test.ts .pi/extensions/session-consistency/test/panel.test.ts .pi/extensions/session-consistency/test/detect.test.ts .pi/extensions/session-consistency/test/context.test.ts
```

当前共 68 项：

| 文件 | 覆盖 |
|---|---|
| `ledger.test.ts` | 读指纹去重、写入事实聚合、快照出栈与取消、取消幂等、统计扣减、变化分类计数、会话重置 |
| `session-start.test.ts` | `-c`（`startup`）恢复自动检测、新会话不检测、拒绝回滚不重复入栈 |
| `session-boundaries.test.ts` | `reload` 保留写入与快照、`reload` 重新比对磁盘、`new` 清空、`resume`/`fork` 恢复读指纹、重新读取后状态刷新 |
| `refresh.test.ts` | 变化筛选、路径去重、重读消息内容 |
| `integration.test.ts` | 正常读写、恢复检测、回滚冲突、A2 三步回滚、A3 边界、空会话与非 TUI 降级 |
| `ux.test.ts` | 恢复时确认框（是/否）、`before_agent_start` 注入提醒与空场景、`/refresh` 后不重复注入、F5 与 `/refresh` 一致 |
| `bridge.test.ts` | 状态导出、命令只消费一次、面板文案、上下文档随状态导出、命令带 payload 参数 |
| `scenario-complex.test.ts` | 综合场景：读两个文件、改一个、新建一个、回滚两次，退出后一改一删，恢复检测、注入提醒、重读后降为 1、`/refresh` 只带已删除文件、冲突回滚拒绝与确认 |
| `scenario-multiline.test.ts` | 多行改动与多次回滚：write 改两行加一行、一次 edit 两处替换、连续五次 `/undo`；多次重读：`/refresh` 有目标、无目标、再次外部改动后自动提醒 |
| `panel.test.ts` | 状态行、面板分区、列宽对齐、长路径截断和回滚文案（T3） |
| `detect.test.ts` | 指纹边界、行级统计、变化分类和两个性能样本（T2） |
| `context.test.ts` | 会话标题/选项标签/搜索片段、对话提取与上下文包渲染、上下文包存储、`/ctx name`/`help`、`/ctx export`/`import` 跨项目交接、`/ctx sessions`/`all`/`search`/`switch` 切换、上下文面板与桌面小面板用的上下文档 |

`test/harness.ts` 用假的 `pi` 与 `ctx` 驱动扩展，不启动 TUI。

### T2 检测测试

```powershell
node --import tsx --test .pi/extensions/session-consistency/test/detect.test.ts
```

检测测试覆盖指纹边界、行级统计与变化分类，并分别验证 200 个 4 KiB 文件和 500 个 200 KiB 文件的比对在 2 秒内完成。
