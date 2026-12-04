# 实践课7：小组分工与协作计划

本文档把实践课6 的需求拆成四条可检查的任务，明确每人负责的代码、测试与文档，规定分支、PR、评审和看板流转方式，并给出接口冻结与文件归属约定。所有任务都对应小组仓库中的一条 Issue，交付后可在 Issue 与 PR 中追溯。

本文档不设日历节点，也不做工作量换算：判定标准只有一条——第 3 节里该任务"验收办法"的复选框全部满足，PR 中有测试结果与评审记录，任务即完成。四条任务全部完成，实践课7 的交付即完成。

## 1. 组员与角色

| 代号 | GitHub 登录名 | 角色 | 负责模块 | 主要交付物 |
|---|---|---|---|---|
| 组员 A | Jing-Zhan | 组长 | 入口、记录与快照、回滚命令 | `index.ts`、`ledger.ts`、需求文档、集成与合并 |
| 组员 B | hhyt28 | 组员 | 指纹与变化检测 | `detect.ts`、检测测试、检测规则说明 |
| 组员 C | jiaqitang-1 | 组员 | 状态行与面板渲染 | `panel.ts`、渲染测试、命令帮助与示例 |
| 组员 D | Xoyeir | 组员 | 重读闭环、集成测试与验收 | `refresh.ts`、集成测试、验收记录、使用说明 |

说明：本文档用"组员 A–D"作为成员代号，正文不写姓名；上表的 GitHub 登录名用于 Issue 指派、PR 评审与提交物署名。

## 2. 需求到任务的拆分

功能：会话一致性检查扩展（`/sync` 面板、状态行、`/undo` 回滚、`/refresh` 重读）。按"一条任务一个人、一个人至少一个 Issue"拆成四项：

| 任务 | 负责人 | 代码文件 | 测试 | 文档 | 对应验收条件 |
|---|---|---|---|---|---|
| T1 入口、记录与回滚 | 组员 A（组长） | `index.ts`、`ledger.ts` | `test/ledger.test.ts`、`test/session-start.test.ts`、`test/session-boundaries.test.ts` | 需求文档、README 记录与回滚一节 | A2、A3④ |
| T2 指纹与变化检测 | 组员 B | `detect.ts` | `test/detect.test.ts` | README 检测规则一节 | A1、A3②③ |
| T3 状态行与面板 | 组员 C | `panel.ts` | `test/panel.test.ts` | 命令帮助、三组示例输出 | A2 面板格式、A3① |
| T4 重读闭环与验收 | 组员 D | `refresh.ts` | `test/refresh.test.ts`、`test/integration.test.ts` | 验收记录、README 使用说明 | A1 第 6 步、A4 |

依赖关系：

```mermaid
graph LR
  T1["T1 入口 + 记录 + 回滚<br/>组员 A"] --> T4["T4 重读 + 集成 + 验收<br/>组员 D"]
  T2["T2 指纹 + 检测<br/>组员 B"] --> T1
  T2 --> T4
  T3["T3 状态行 + 面板<br/>组员 C"] --> T1
  T3 --> T4
  C0["接口约定<br/>需求文档 4.3 / 5.2"] --> T1
  C0 --> T2
  C0 --> T3
```

- T2 与 T3 只依赖需求文档第 4.3、5.2 节已固定的数据结构与函数名，两者可并行开发。
- T1 是组装方：先按约定交出类型与记录函数（第一个 PR），再接命令与快捷键。
- T4 的集成测试依赖 T1–T3 合入；`refresh.ts` 的消息组装可以与 T1–T3 同时写，不阻塞。

## 3. 四条任务 Issue（可直接复制创建）

创建位置：小组仓库的 Issues。每条创建后在 Assignees 指派负责人，并加入小组 Project 看板。

### T1

```markdown
## 关联需求
#<需求 Issue 编号>

## 本任务要做什么
实现扩展入口与记录模块：
1. 订阅 `tool_result`（read）记录读指纹并通过 `appendEntry("consistency/read", fp)` 持久化；
2. 订阅 `tool_call`（write/edit）在放行前保存写入前内容并压入快照栈；
3. 订阅 `tool_result`（write/edit）合并写入记录、调用 `detect` 计算增删行数、刷新状态行；
4. 订阅 `session_start`，按 `reason` 处理 startup/resume/reload/fork/new 五种情况，并在恢复出读指纹时执行一次变化检测（见需求文档 4.5 节：`-c` 的 `reason` 是 `startup`，不能只看 `reason`）；
5. 注册 `/sync`、`/undo` 命令与 `Ctrl+U` 快捷键。

## 交付物
- `.pi/extensions/session-consistency/index.ts`
- `.pi/extensions/session-consistency/ledger.ts`
- `test/ledger.test.ts`
- `test/session-start.test.ts`
- README 中"记录与回滚"小节

## 验收办法
- [ ] 会话中执行一次 `edit` 后 `/sync` 面板列出该文件，`/undo` 能恢复写入前内容
- [ ] 新建文件后 `/undo` 该文件被删除，状态行写入计数减一
- [ ] `Ctrl+U` 与 `/undo` 行为一致，连续执行可逐步回滚
- [ ] 新会话直接 `/undo` 输出"本会话没有可回滚的写入记录。"
- [ ] `-c` 恢复会话（`reason` 为 `startup`）时，只要恢复了读指纹就自动检测并提示，不需要手动 `/sync`；`new` 会清空记录
- [ ] `/reload` 保留本会话的写入记录与快照（状态行写入计数不归零，`/undo` 仍可用）；`/resume`、`fork` 从会话条目恢复读指纹并检测
- [ ] 重新 `read` 一个已标记为"已读变化"的文件后，状态行的已读变化立即归零，不需要手动 `/sync`
- [ ] 回滚冲突时选择"不覆盖"后，快照不重复入栈（可回滚步数不变），后续 `/undo` 仍按一步一次生效
- [ ] `node --import tsx --test .pi/extensions/session-consistency/test/ledger.test.ts`、`test/session-start.test.ts`、`test/session-boundaries.test.ts` 全部通过
```

### T2

```markdown
## 关联需求
#<需求 Issue 编号>

## 本任务要做什么
实现指纹与变化检测模块：
1. `fingerprintFile(path)`：计算 sha256、字节数，处理文件不存在、超过 2 MB、二进制文件三种情况；
2. `diffStat(before, after)`：由写入前后内容计算 `+X −Y`，覆盖新建文件与写空内容；
3. `classifyDrift(fingerprints, cwd)`：读指纹与磁盘比对，输出 `read-changed`、`read-deleted`、`read-unchanged` 三类结果。

## 交付物
- `.pi/extensions/session-consistency/detect.ts`
- `test/detect.test.ts`
- README 中"检测规则"小节（分类判定条件与边界处理）

## 验收办法
- [ ] 内容改动后 `classifyDrift` 返回 `read-changed`，删除文件后返回 `read-deleted`，未改动返回 `read-unchanged`
- [ ] 新建文件 `diffStat(null, content)` 返回 `+N −0`，写空内容返回 `+0 −N`，无变化返回 `+0 −0`
- [ ] 同一文件改动一行时返回值与 `git diff --stat` 的行数一致
- [ ] 超过 2 MB 的文件返回"跳过指纹"标记，不抛异常
- [ ] 200 个 4 KB 文件的比对在 2 秒内完成（与 `test/detect.test.ts` 的性能用例同一口径）
- [ ] `node --import tsx --test .pi/extensions/session-consistency/test/detect.test.ts` 全部通过
```

### T3

```markdown
## 关联需求
#<需求 Issue 编号>

## 本任务要做什么
实现呈现模块：
1. `renderStatus(ledger, drift)`：状态行文本"写入 N 文件 +X −Y · 已读变化 M"；
2. `renderPanel(ledger, drift, options)`：`/sync` 面板，两个分区（已读变化 / 本会话写入），无内容时输出空状态文案；
3. `renderUndoResult(entry, remaining)`、`renderConflictPrompt(path)`：回滚结果与冲突提示文案；
4. `truncatePath(path, max)`：长路径中间截断，保留文件名与末尾两级目录。

## 交付物
- `.pi/extensions/session-consistency/panel.ts`
- `test/panel.test.ts`
- 命令 `description` 文案与三组示例输出（正常 / 空 / 含失败）

## 验收办法
- [ ] 两个已读变化 + 两个写入文件时，输出与需求文档 4.4 节格式逐字一致（含分区标题、缩进与列对齐）
- [ ] 已读变化分区的 N 为"有变化的文件数"（含已读文件已删除），与 M"本会话读过总数"分开统计，与需求文档 4.4 节口径表一致
- [ ] "已读文件已删除"行同样给出读取时间，标签与详情之间至少一个空格
- [ ] 无内容时状态行显示 `写入 0 文件 +0 −0 · 已读变化 0`，面板显示空状态文案
- [ ] 路径超过 60 字符时中间截断，仍能看到文件名与末尾两级目录
- [ ] 写入次数与失败次数按需求文档 4.4 节格式对齐，右侧数值列不串位
- [ ] `node --import tsx --test .pi/extensions/session-consistency/test/panel.test.ts` 全部通过
```

### T4

```markdown
## 关联需求
#<需求 Issue 编号>

## 本任务要做什么
实现重读闭环并完成集成测试与验收：
1. `refresh.ts`：从检测结果中挑出 `read-changed` / `read-deleted` 文件，组装成一条用户消息，通过 `sendUserMessage` 追加到会话；非 TUI 模式下给出"当前模式不支持"提示；
2. 与组员 A 配合完成 `appendEntry` 读回、`sendUserMessage` 行为的最小验证，把结论写进本 Issue 评论；
3. 编写 `test/integration.test.ts`，用合成事件序列覆盖：正常读写、恢复会话检测、回滚冲突、空会话四种路径；
4. 按需求文档第 6 节执行 A1–A4，产出 `docs/07-acceptance.md`，其中包含原版终端对照截图（关闭扩展目录后恢复会话无提示的画面）。

## 交付物
- `.pi/extensions/session-consistency/refresh.ts`
- `test/refresh.test.ts`、`test/integration.test.ts`、`test/fixtures/*`
- `docs/07-acceptance.md`
- README 中"使用说明"小节（启用方式、三个命令、已知限制）

## 验收办法
- [ ] 最小验证结论写入 Issue 评论，明确 `appendEntry` 读回与 `sendUserMessage` 是否可用，不可用时给出降级方案
- [ ] 集成测试四种路径全部通过
- [ ] A1–A4 逐条执行并记录，A4 中包含关闭扩展目录后原有命令行为的复测
- [ ] `/refresh` 在 `-p` 模式下的提示文案经实测
- [ ] `node --import tsx --test .pi/extensions/session-consistency/test/integration.test.ts` 全部通过
```

## 4. 每人的工作明细

### 4.1 组员 A（组长）

| 项 | 内容 |
|---|---|
| 代码 | `ledger.ts`：读指纹索引、写入记录表、快照栈、会话边界处理、`appendEntry` 读写；`index.ts`：命令与快捷键注册、事件订阅与串联 |
| 测试 | `test/ledger.test.ts`：指纹入表、写入合并、快照入栈出栈、回滚冲突检测、取消幂等、五种 `session_start` 处理；`test/session-start.test.ts`：`-c` 恢复自动检测、新会话不检测、拒绝回滚不重复入栈 |
| 文档 | 《需求分析文档》、README"记录与回滚"小节（数据结构、命令用法、快照上限） |
| 评审 | T4 的 PR（重点：降级路径、验收记录完整性） |
| 组长职责 | 建看板、建需求 Issue 与四条任务 Issue、指派负责人、冻结接口、合并 PR、A1–A4 通过后关闭需求 Issue |
| 交付证据 | T1 的 PR、四条 Issue 的指派记录、合并记录、需求 Issue 关闭评论 |

### 4.2 组员 B

| 项 | 内容 |
|---|---|
| 代码 | `detect.ts`：`fingerprintFile`、`diffStat`、`classifyDrift`，含大文件与二进制跳过逻辑 |
| 测试 | `test/detect.test.ts`：三类分类、新建/写空/无变化、单行改动对照、超限文件、200 文件比对性能 |
| 文档 | README"检测规则"小节（判定条件、2 MB 上限、二进制处理） |
| 评审 | T3 的 PR（重点：面板格式与需求的对应、空状态） |
| 交付证据 | T2 的 PR、在 T3 PR 下的评审评论（含一次 `+X −Y` 与 `git diff --stat` 的对照结果） |

### 4.3 组员 C

| 项 | 内容 |
|---|---|
| 代码 | `panel.ts`：状态行、`/sync` 面板两分区、回滚结果与冲突文案、路径截断、数值列对齐 |
| 测试 | `test/panel.test.ts`：正常/空/含失败、超长路径、单文件多次、多文件排序 |
| 文档 | 三个命令的 `description` 文案、三组示例输出（供 README 与验收记录引用） |
| 评审 | T2 的 PR（重点：分类结果是否稳定、边界输入是否抛异常） |
| 交付证据 | T3 的 PR、在 T2 PR 下的评审评论（含一次边界输入的复现结果） |

### 4.4 组员 D

| 项 | 内容 |
|---|---|
| 代码 | `refresh.ts`：挑出变化文件、组装重读消息、模式判断；`test/fixtures/*`：四种事件序列 |
| 测试 | `test/refresh.test.ts`、`test/integration.test.ts`：正常读写、恢复检测、回滚冲突、空会话 |
| 文档 | `docs/07-acceptance.md`（A1–A4 执行记录与截图，含原版对照截图）、README"使用说明"小节 |
| 评审 | T1 的 PR（重点：快照时机、回滚后统计扣减、`session_start` 分支） |
| 交付证据 | T4 的 PR、验收记录链接、在 T1 PR 下的评审评论 |

任务按文件与职责切分，不换算工作量、不设完成时限。每项任务的完成标准就是第 3 节该任务"验收办法"里的复选框全部勾上，并在 PR 中留下证据；组员 A 另外承担组长事务（看板、合并、Issue 收尾）。

## 5. 接口冻结与文件归属

| 文件 | 负责人 | 其他成员的修改方式 |
|---|---|---|
| `index.ts` | 组员 A | 只读；需要新增命令或事件时在 T1 的 Issue 中提出 |
| `ledger.ts` | 组员 A | 只读；类型变更需在群里说明并同步更新需求文档 4.3 节 |
| `detect.ts` | 组员 B | 只读 |
| `panel.ts` | 组员 C | 只读 |
| `refresh.ts` | 组员 D | 只读 |
| `test/fixtures/*` | 组员 D | 其他成员新增用例时放在自己的测试文件里 |

接口冻结时机：第一次提交 PR 之前，A/B/C 三方在 Issue 中确认 `ChangeRecord`、`ReadFingerprint`、`DriftItem` 三个结构体与第 5.2 节的函数签名，确认后写进需求文档，之后按冻结版本开发；已经冻结的内容不因为赶进度而临时改。

## 6. 协作流程

1. 看板：在 Organization 的 Projects 新建 Board，列为 `Todo` / `In progress` / `In review` / `Done`；需求 Issue 与四条任务 Issue 都加入同一看板。
2. 分支：从 `main` 建分支，命名 `feat/session-consistency-<任务号>`，例如 `feat/session-consistency-t2`。
3. 提交：只提交本人负责的文件；提交信息带任务号，例如 `feat(ext): 指纹与变化检测 (T2)`。
4. PR：作者本人提交，正文包含：改动摘要、关联任务（`Closes #<任务号>`）与需求（`Refs #<需求号>`）、复现步骤、测试命令与结果。
5. 评审：评审人按下表运行至少一个用例，在 PR 中留下输入、结果与意见；作者回应后由组长合并。
6. 流转：PR 合并后任务 Issue 移到 `Done`；A1–A4 全部通过后，由组长在需求 Issue 中附验收记录并关闭。

## 7. 交叉评审矩阵

| PR | 作者 | 评审人 | 必须运行的用例 | 评审要点 |
|---|---|---|---|---|
| T1 入口、记录与回滚 | 组员 A | 组员 D | 会话中 `edit` 一次后 `/undo` | 快照入栈在写入前、回滚后统计扣减正确、`session_start` 五个分支都有处理 |
| T2 指纹与变化检测 | 组员 B | 组员 C | 改动一行后 `classifyDrift` 与 `git diff --stat` 对照 | 分类稳定、超限文件不抛异常、性能用例可复现 |
| T3 状态行与面板 | 组员 C | 组员 B | 空会话 `/sync` + 两文件场景 | 输出与需求 4.4 节一致、空状态、截断与对齐 |
| T4 重读闭环与验收 | 组员 D | 组员 A | 恢复会话后 `/refresh` | 降级路径可复现、A1–A4 记录完整、原版对照截图清晰 |

## 8. 推进顺序（只表示依赖，不设时间节点）

四条任务全部完成才算交付完成，谁的完成得快不影响别人的验收口径。下面是建议的推进顺序，"前置条件"没满足时先做能做的部分（例如 T4 的 `refresh.ts` 消息组装不依赖 T1–T3）。

| 顺序 | 前置条件 | 内容 | 产出 |
|---|---|---|---|
| 1 | 需求文档定稿 | 建看板与四个任务 Issue；确认三个数据结构与函数签名 | 需求 Issue、四条任务 Issue、冻结记录 |
| 2 | 顺序 1 | T2、T3 开始写测试与实现；T4 做 `appendEntry` 与 `sendUserMessage` 两个最小验证 | T2、T3 的 PR，T4 的验证结论 |
| 3 | T1 已合入 `main` | T1 接入命令、快捷键与 `session_start` 分支；T4 写 `refresh.ts` 与 fixtures | T1、T4 的 PR |
| 4 | T1–T3 合入 | T4 写集成测试；A1–A4 首轮执行；交叉评审与修改 | 验收记录初稿、评审意见处理完毕 |
| 5 | 顺序 4 | A1–A4 复测、原版对照截图、需求 Issue 收尾、个人 Issue 材料整理 | 关闭需求 Issue、四份个人 Issue |

## 9. 提交物与证据清单

| 提交物 | 负责人 | 存放位置 |
|---|---|---|
| 需求分析文档 | 组员 A | 小组仓库 `docs/06-feature-proposal.md` |
| 需求 Issue（实践课6） | 组员 A | 小组仓库 <https://github.com/Learning-Rate-LR/pi-hunnu-2026/issues/6> |
| 四条任务 Issue 与看板 | 组员 A | 小组仓库 Issues（#4 #7 #8 #9）、看板 <https://github.com/orgs/Learning-Rate-LR/projects/2> |
| 扩展实现（五个模块 + 测试） | A/B/C/D 各自模块 | 小组仓库 `.pi/extensions/session-consistency/` |
| 验收记录（A1–A4 + 原版对照截图） | 组员 D | 小组仓库 `docs/07-acceptance.md` |
| 个人实践课7 Issue | 每人各一条 | 课程作业仓库 Issues |

## 10. 个人实践课7 Issue 模板

每位组员用自己的账号在课程作业仓库提交一条 Issue，标题为 `实践课7：Pi Agent小组协作开发 [姓名拼音]`，正文按下表填写：

```markdown
- 组号：第 14 组
- 小组 Project 看板：<看板链接>
- 实践 06 的小组需求 Issue：<需求 Issue 链接>
- 我负责的任务 Issue：<本人任务 Issue 链接>
- 我的贡献：<完成的模块、测试与文档，一句话说明结果>
- 贡献证据：<本人 PR 链接、评审评论链接、测试或验收记录链接>
```

四位组员的任务与评审对象按第 2、4、7 节填写；评审评论需出现在对方 PR 中，作为"贡献证据"的链接来源。

## 11. 协调约定

1. **接口先行**：第一次提交 PR 之前冻结数据结构与函数签名，之后任何变更需在对应 Issue 中说明影响范围，并同步更新需求文档第 4.3、5.2 节。
2. **文件归属**：每人只改自己负责的文件（第 5 节表），跨文件改动在 Issue 中提出，由负责人改。
3. **提交粒度**：一个 PR 对应一条任务，不混入其他人的改动；PR 标题带任务号，便于看板关联。
4. **阻塞处理**：任一任务的验证结论与预期不符（例如 `appendEntry` 读回不可用），由该任务负责人在 Issue 中记录现象、给出降级方案，组长确认后再继续，避免带病合并。
5. **进度同步**：每完成一条任务就在群里说明看板状态变化；需求 Issue 中追加一条进度评论，作为实践课8 的交接材料。
6. **构建与检查边界**：本次只交付 `.pi/extensions/session-consistency/`，不改 `packages/**`。需要重新构建时用 `npm run build:offline`；不要跑 `npm run build`、`npm run generate:models`、`npm run hydrate:model-data`，它们会从 models.dev 重新生成 `packages/ai/src/models.generated.ts`，生成结果与课程基线快照不一致，会引入 `gemini-4-argon`（OpenCode Go 适配器不支持的 `google-generative-ai` 接口）与若干测试引用的旧模型 ID 丢失两类报错。同理，`npm run check` 在基线上本来就跑不过，不作为本组任何任务的验收项；本组的验收口径是各任务的测试文件全过 + 用 `node .\packages\coding-agent\dist\cli.js` 实测。如果确实需要修模型目录，单独开一条核心代码任务，由组长决定是否纳入。
