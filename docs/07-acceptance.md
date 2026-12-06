# 实践 07：会话一致性扩展验收记录

## 1. 验收范围

| 项目 | 内容 |
|---|---|
| 关联需求 | 需求分析文档第 6 节 A1–A4 |
| 关联任务 | 小组 Issue #9（T4） |
| 验收日期 | 2026-12-06 |
| 代码基线 | `cbda003`（PR #5 合并后的 `main`） |
| 分支 | `feat/session-consistency-t4` |
| 运行环境 | Windows 11，Node.js `v24.14.1`，Pi `v0.86.1` |
| 模型 | SiliconFlow `Pro/moonshotai/Kimi-K2.6` |

本记录基于 T1 已合并版本。组员 B/C 的 T2、T3 仍分别在 PR #10、#11 中评审；
两个 PR 合并后，T4 需要先变基到最新 `main`，再复跑本页的自动测试和 A1–A4。

## 2. 自动验证

### 2.1 Refresh 单元测试

```powershell
node --import tsx --test .pi/extensions/session-consistency/test/refresh.test.ts
```

结果：`2 passed, 0 failed`。验证 `read-changed` / `read-deleted` 筛选、
同一路径去重、消息中的修改/删除标记与"不要修改文件"约束。

### 2.2 集成测试

```powershell
node --import tsx --test .pi/extensions/session-consistency/test/integration.test.ts
```

结果：`7 passed, 0 failed`，覆盖：

| 用例 | 实际结果 |
|---|---|
| 正常读写 | 状态行从 `写入 0 文件` 更新为 `写入 1 文件 +1 −1`，面板包含 `profile.txt` |
| 恢复检测与刷新 | `startup` 恢复后显示 `已读变化 1`；`/refresh` 追加消息；重新 `read` 后归零 |
| 回滚冲突 | 拒绝时保留外部内容；确认后恢复写入前内容 |
| A2 三步回滚 | 两次 `edit` 加一次 `write` 后，连续三次 `/undo` 还原两个文件 |
| A3 边界 | 删除分类为 `已读文件已删除`；三连 `edit` 在面板聚合为 `3 次` |
| 空会话 | 不产生刷新消息，面板显示空状态 |
| 非 TUI 降级 | `print` 模式不调用 `sendUserMessage`，返回不支持提示 |

### 2.3 扩展全量测试

```powershell
node --import tsx --test `
  .pi/extensions/session-consistency/test/ledger.test.ts `
  .pi/extensions/session-consistency/test/session-start.test.ts `
  .pi/extensions/session-consistency/test/session-boundaries.test.ts `
  .pi/extensions/session-consistency/test/refresh.test.ts `
  .pi/extensions/session-consistency/test/integration.test.ts `
  .pi/extensions/session-consistency/test/panel.test.ts `
  .pi/extensions/session-consistency/test/detect.test.ts
```

结果：`49 passed, 0 failed`。

## 3. 最小接口验证

### 3.1 `appendEntry` 跨会话读回

使用临时探针扩展先执行：

```powershell
node .\packages\coding-agent\dist\bundle\cli.js `
  --model siliconflow/Pro/moonshotai/Kimi-K2.6 `
  --extension <probe> --session-dir <dir> `
  -p '/probe-append' '只回答两个字：正常'
```

输出：

```text
PROBE_APPEND_WRITTEN
[P4] Agent 即将请求模型
正常
```

随后使用同一会话目录和 `-c` 读取：

```powershell
node .\packages\coding-agent\dist\bundle\cli.js `
  --model siliconflow/Pro/moonshotai/Kimi-K2.6 `
  --extension <probe> --session-dir <dir> `
  -c -p '/probe-read'
```

输出：

```text
PROBE_APPEND_READBACK=APPEND_ENTRY_OK
```

结论：`appendEntry` 写入的自定义条目可以在 `-c` 恢复后通过
`ctx.sessionManager.getEntries()` 读回，无需旁路文件降级。

### 3.2 `sendUserMessage`

临时探针实际调用 `pi.sendUserMessage("只回答两个字：发送")`，输出：

```text
PROBE_SEND_USER_MESSAGE_INVOKED
[P4] Agent 即将请求模型
```

说明该接口能触发 Agent 回合。TUI 的 A1 实测进一步确认模型会读取新内容并返回回复；
`print` 模式不会等待异步回合完成，因此 `/refresh` 明确限制为 TUI。

### 3.3 `/refresh` 的 `-p` 模式提示

实际命令：

```powershell
node .\packages\coding-agent\dist\bundle\cli.js `
  --model siliconflow/Pro/moonshotai/Kimi-K2.6 `
  -p "/refresh"
```

实际输出：

```text
当前模式不支持 /refresh，请在交互式 TUI 中运行。
```

## 4. A1：恢复检测与重读闭环

### 4.1 操作

1. 在会话 A 中让 Pi 使用 `read` 读取临时交接单，保存指纹。
2. 退出后将启动命令从 `river-OLD-7319` 改成 `river-NEW-7319`。
3. 使用 `-c` 恢复同一会话。
4. 输入 `/refresh`。

### 4.2 实际结果

恢复时出现：

```text
Warning: 已读文件中有 1 个在磁盘上发生变化，输入 /sync 查看详情。
```

面板显示：

```text
会话一致性（基线 cbda003）

已读变化（1 个文件，共读过 1 个）
  …/my-docs-acceptance-handoff.txt  已读变化        读取于 22:39，磁盘已修改

本会话写入（0 个文件，write/edit 共 0 次调用，失败 0 次）
```

执行 `/refresh` 后：

```text
已让模型重新读取 1 个变化文件：../my-docs-acceptance-handoff.txt。
```

模型实际重新调用 `read`，回答从旧值更新为：

```text
待办：补充 README 的启动说明
启动命令：npm run demo -- --profile river-NEW-7319
```

状态行最终回到：

```text
写入 0 文件 +0 −0 · 已读变化 0
```

![A1 恢复后执行 /refresh](images/07-a1-refresh.png)

## 5. A2：写入面板与连续回滚

通过 `integration.test.ts` 的合成事件执行：

1. `demo.txt`：`alpha` → `beta`。
2. `demo.txt`：`beta` → `gamma`。
3. 新建 `note.md`。
4. `/sync`。
5. 连续执行三次 `/undo`。
6. 第四次 `/undo`。

实际状态：

```text
写入 2 文件 +3 −2 · 已读变化 0
```

三次回滚后：

- `note.md` 被删除。
- `demo.txt` 依次恢复为 `beta`、`alpha`。
- 状态行回到 `写入 0 文件 +0 −0 · 已读变化 0`。
- 第四次 `/undo` 返回 `本会话没有可回滚的写入记录。`

## 6. A3：边界情况

| 场景 | 实际结果 |
|---|---|
| 新会话直接 `/sync` | `会话一致性：本会话没有读取或写入文件。` |
| 恢复前删除已读文件 | 分类为 `已读文件已删除`，状态行 `已读变化 1` |
| 同一文件连续三次 `edit` | 面板只显示一行，调用次数为 `3 次` |
| 写入后被外部修改再 `/undo` | 弹出冲突确认；拒绝时文件保持外部内容，确认后恢复旧内容 |

## 7. A4：已有功能回归

| 检查 | 实际结果 |
|---|---|
| `--version` | `0.86.1` |
| `-p "只回答两个字：正常"` | `正常` |
| `/session` | 正常显示会话文件、ID、消息数、工具调用数与 token 统计 |
| `/export` | 生成 `pi-session-…html` 会话导出文件 |
| `/undo` | 无可回滚内容时显示 `本会话没有可回滚的写入记录。` |
| 禁用扩展后 `-c` | 恢复旧会话但无变化警告、无面板、无状态行 |

原版对照命令：

```powershell
node .\packages\coding-agent\dist\bundle\cli.js --no-extensions -c
```

![禁用扩展后恢复会话无提示](images/07-a4-original.png)

## 8. 结论

- `/refresh` 能筛选修改和删除文件，并通过 `sendUserMessage` 驱动模型重读。
- 非 TUI 模式会明确提示不支持；`-p` 模式实测输出正确。
- `appendEntry` 跨会话读回可用，`sendUserMessage` 能触发 Agent 回合。
- 自动测试覆盖正常读写、恢复检测、回滚冲突、A2/A3 边界与空会话。
- A4 的原版命令和禁用扩展对照均正常。

已知限制：

1. 写入快照只在本次进程内保存，恢复会话后不能跨进程回滚。
2. 超过 2 MB 或含二进制内容的文件不参与读指纹检测。
3. `/refresh` 只在 TUI 中可用。
4. T2/T3 合并后需要复跑一次完整验收。
