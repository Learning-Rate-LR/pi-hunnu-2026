# 演示视频用例与复现步骤

[第 14 组功能验收演示视频](videos/pi-agent-team14-demo.mp4) · 4 分 01 秒，含中文讲解与字幕

00:25 查看文件读写记录 · 00:53 逐步撤销 · 01:13 检测外部修改与重读 · 02:03 处理撤销冲突 · 02:31 搜索与切换会话 · 03:00 跨项目交接 · 03:41 演示总结

本文档面向录制演示视频的组员，给出从一台新电脑拉取项目、安装依赖、启动 Pi、运行自动检查到逐段录制演示用例的完整步骤。所有命令默认在 Windows 的 PowerShell 中执行，后续命令默认在仓库根目录 `pi-hunnu-2026` 中执行。

仓库地址：https://github.com/Learning-Rate-LR/pi-hunnu-2026

默认分支：`main`

关联文档：`docs/06-feature-proposal.md`、`docs/07-acceptance.md`、`team-docs/本地启动与验收测试用例.md`。

## 一、演示目标与用例清单

录制目标是在一台新拉取的仓库上，按顺序展示会话一致性扩展的全部主要功能，以及追加的上下文管理功能。下表给出用例和入口的对应关系，录制时按编号顺序进行。

| 用例 | 演示功能 | 操作入口 | 主要画面变化 |
|---|---|---|---|
| D01 | 扩展加载、状态行、初始面板 | 启动 Pi | 状态行出现，右侧面板自动打开，统计为 0 |
| D02 | 读取文件并记录读指纹 | 让模型读取四个演示文件 | 状态行保持不变，为后续恢复检测准备数据 |
| D03 | 多行改动、多处替换与新建文件 | 让模型执行 write 与 edit | 状态行与面板写入文件数、增删行数变化 |
| D04 | 连续多次撤销 | 面板按钮与 `/undo` | 文件逐个恢复，可回滚步数递减 |
| D05 | 外部改动与恢复检测 | 退出、修改文件、`-c` 恢复 | 已读变化出现，确认框与面板提示出现 |
| D06 | 自动重读与手动重读 | 输入 `继续`、`/refresh` | 已读变化从 3 降到 1，再降到 0 |
| D07 | 再次外部改动后的自动提醒 | 修改文件后输入 `继续` | 提醒再次注入，模型重读新内容 |
| D08 | 外部改动后的冲突回滚 | `/undo` 确认框 | 拒绝不占步数，确认后恢复写入前内容 |
| D09 | 上下文管理命名、概览与搜索 | `/ctx` 命令族 | 面板显示会话概况、搜索片段与会话切换 |
| D10 | 小面板上下文管理卡片 | 右侧小窗口按钮与输入框 | 命名、切换、搜索、导出、导入均在窗口完成 |
| D11 | 跨项目上下文包与跨项目切换 | 第二个项目目录 | 在另一个项目导入上下文并追加回答 |
| S01 | 新建文件撤销 | `/undo` | 新建的文件被删除 |
| S02 | 空撤销与空重读 | `/undo`、`/refresh` | 出现无记录与无变化提示 |
| S03 | 重载保留本次写入 | `/reload` | 状态行与撤销能力保留 |
| S04 | 恢复会话确认框选是 | `-c` 恢复后选是 | 等价于执行一次 `/refresh` |
| S05 | 禁用扩展的原版对照 | 重命名扩展目录 | 恢复会话后没有状态行与面板提示 |

## 二、首次运行环境准备

### A. 需要的软件与账号

| 项目 | 要求 | 检查方式 |
|---|---|---|
| 操作系统 | Windows 10 或 Windows 11 | 本次验证在 Windows 上完成 |
| Git | 可执行 `git clone` | `git --version` 有版本输出 |
| Node.js | 22.19.0 或更新版本 | `node --version`，要求来自仓库 `package.json` 的 `engines` 字段 |
| npm | 随 Node.js 安装 | `npm --version` 有版本输出 |
| DeepSeek API Key | 用于模型对话 | 在 DeepSeek 开放平台创建，只写入当前 PowerShell 窗口的环境变量 |
| Edge 或 Chrome | 可选，用于右侧小面板 | 启动器优先使用 Edge 应用窗口，没有 Edge 时使用默认浏览器 |
| 网络 | 能访问 `github.com` 与 npm registry | 克隆仓库和安装依赖时使用 |

### B. Step 1 拉取项目

在 PowerShell 中执行下面的命令，把仓库克隆到桌面目录：

```powershell
cd $HOME\Desktop
git clone https://github.com/Learning-Rate-LR/pi-hunnu-2026.git
cd pi-hunnu-2026
```

命令说明：

1. `cd $HOME\Desktop` 是保存仓库的位置，可以换成任意可写目录。
2. 后续所有命令都在 `pi-hunnu-2026` 目录中执行，可以用 `Get-Location` 确认当前目录。
3. 检查分支与最近提交：

```powershell
git branch --show-current
git log -1 --oneline
```

预期第一行显示 `main`，第二行显示一条提交记录。如果之前已经拉取过仓库，进入目录后执行 `git pull` 获取远程更新。

### C. Step 2 安装依赖并构建

在仓库根目录执行：

```powershell
npm ci --ignore-scripts
npm run build:offline
```

命令说明：

1. `npm ci --ignore-scripts` 按 `package-lock.json` 安装依赖，跳过安装生命周期脚本，适合首次安装。
2. `npm run build:offline` 使用仓库已有模型数据完成构建，不访问模型目录网络。该命令耗时较长，等待终端重新出现提示符即完成。
3. 不建议执行 `npm run build`，该命令会联网刷新模型数据，可能引入与课程基线无关的改动。

检查构建产物是否存在：

```powershell
Test-Path .\packages\coding-agent\dist\cli.js
```

预期输出为 `True`。如果输出为 `False`，重新执行 `npm run build:offline` 并查看报错信息。

### D. Step 3 设置模型密钥

在同一个 PowerShell 窗口执行：

```powershell
$env:DEEPSEEK_API_KEY = "在这里填你的 DeepSeek API Key"
$env:HTTPS_PROXY = ""
$env:HTTP_PROXY = ""
```

命令说明：

1. 环境变量只对当前 PowerShell 窗口生效，新开窗口后需要重新执行。
2. 不要把密钥写入仓库文件，也不要在录制画面中显示密钥。设置完成后可执行 `cls` 清屏。
3. 如果本机访问模型接口需要代理，可保留原来的 `HTTPS_PROXY` 与 `HTTP_PROXY` 设置，不执行后两行。
4. 检查变量是否设置成功：

```powershell
Test-Path Env:DEEPSEEK_API_KEY
```

预期输出为 `True`。

### E. Step 4 运行一键自动检查

在仓库根目录执行：

```powershell
node tools\verify-all.mjs
```

该脚本只使用 Node.js 自带的模块，不调用模型接口，检查三类内容：

| 检查项 | 检查内容 | 预期输出 |
|---|---|---|
| 关键文件存在 | 构建产物、扩展模块、面板脚本、演示脚本、需求文档共 13 个文件 | `[通过] 关键文件存在` |
| 自动化测试 | 发现 `.pi/extensions/session-consistency/test` 下 12 个测试文件并逐个执行 | `[通过] 自动化测试` 与 68 项全部通过 |
| 桌面小面板服务与接口 | 在随机本机端口启动面板服务，检查页面元素、状态转发、带参数命令与非法命令校验 | `[通过] 桌面小面板服务与接口` |

本次本地执行输出如下，用时数字随机器性能变化：

```text
[通过] 关键文件存在：13 个文件齐全
[通过] 自动化测试：68 项全部通过，用时 28.7 秒，覆盖 12 个测试文件
[通过] 桌面小面板服务与接口：页面、状态转发、带参数命令、非法命令校验正常

共 3 项检查，通过 3 项，失败 0 项。
```

退出码为 0 表示通过。若出现失败项，终端会打印失败原因和测试末尾输出；常见处理方式见本文第四节。

### F. Step 5 准备第二次会话与演示文件

为了让 D09、D10 的会话列表与搜索有内容可看，建议在正式录制前先创建一个备用会话。执行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools\run-demo.ps1
```

启动后在 Pi 中输入：

```text
这是一个备用会话，用来演示跨会话搜索，口令是橘子汽水。
```

等待模型回复，输入 `/exit` 退出。该会话会保存在本项目的会话目录中。

接着重置演示文件：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools\prepare-demo.ps1
```

该脚本会写入四个演示文件并删除临时的 `tmp1.md`、`tmp2.md`、`tmp.md`：

| 文件 | 初始内容 |
|---|---|
| `demo-consistency\handoff.txt` | 交接单：把 demo 的超时时间从 30 秒改成 60 秒；启动命令：npm run demo -- --profile alpha |
| `demo-consistency\demo.txt` | 第一行、第二行、第三行，各占一行 |
| `demo-consistency\notes.md` | n1、n2、n3，各占一行 |
| `demo-consistency\config.txt` | host=localhost、port=8080、timeout=30、retries=3、debug=false，各占一行 |

### G. Step 6 正式启动与重置

正式录制时执行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools\run-demo.ps1
```

预期画面：

1. 终端底部状态行显示 `写入 0 文件 +0 −0 · 已读变化 0`。
2. 右侧出现标题为 `会话一致性` 的小窗口，包含头部、统计区、本会话树、三个操作按钮和下方的上下文管理卡片。
3. 面板统计区显示写入文件 0、增删行数 +0 −0、已读变化 0，一致性 100%。
4. 上下文管理卡片在启动约 1 秒后显示当前会话、会话列表、状态为 0 个上下文包。

录制过程中需要重新开始一段时，按下面步骤操作：

1. 在 Pi 中输入 `/exit` 退出。
2. 执行 `tools\prepare-demo.ps1` 重置演示文件。
3. 重新执行 `tools\run-demo.ps1` 开启新会话，或执行 `tools\run-demo.ps1 -c` 恢复上一次会话。
4. 如果右侧小窗口还是旧界面或显示未连接，关闭小窗口后重启 Pi，扩展会重新拉起面板服务与窗口。

## 三、演示用例

下面的每个用例都给出录制目标、前置状态、操作步骤、预期结果和录制提示。命令行与模型输入都放在代码块中，可直接复制。

### 用例 D01 启动与初始界面

- 录制目标：展示扩展加载、状态行、右侧面板和上下文管理卡片的初始状态。
- 前置状态：完成第二节 Step 6，Pi 正在新会话中。
- 操作步骤：
  - Step 1 保持 Pi 启动后的空闲画面 2 秒，让状态行和右侧面板完整出现。
  - Step 2 用鼠标指向右侧面板的统计区、本会话树和底部上下文管理卡片。
- 预期结果：状态行显示 `写入 0 文件 +0 −0 · 已读变化 0`；右侧面板统计为 0，一致性 100%；上下文卡片显示当前会话、会话列表与 0 个上下文包。
- 录制提示：开始录制前先关闭无关窗口，并把右侧面板窗口移到屏幕右侧，避免遮挡终端里的对话内容。

### 用例 D02 读取四个演示文件

- 录制目标：展示读指纹的记录过程，为恢复检测准备数据。
- 前置状态：D01 完成，当前会话为空。
- 操作步骤：
  - Step 1 在 Pi 中输入下面的提示词并回车：
    ```text
    分别读取 demo-consistency/handoff.txt、demo-consistency/demo.txt、demo-consistency/notes.md、demo-consistency/config.txt，每个文件用一句话告诉我内容。
    ```
  - Step 2 等待模型调用 `read` 并回复四个文件的内容。
- 预期结果：模型执行四次 `read`；状态行仍为 `写入 0 文件 +0 −0 · 已读变化 0`；右侧面板统计保持 0；上下文卡片里的会话标题更新为首条用户消息的内容。
- 录制提示：面板中的读取变化列表只显示发生变化的已读文件，读取完成后暂时显示 0 条，这是预期行为；真正的变化会在 D05 恢复会话时出现。

### 用例 D03 多行改动、多处替换与新建文件

- 录制目标：展示写入记录、增删行数统计、一次 edit 两处替换和新建文件。
- 前置状态：D02 完成，状态行为 `写入 0 文件 +0 −0 · 已读变化 0`。
- 操作步骤：
  - Step 1 输入下面提示词，让模型用 write 改 `config.txt`：
    ```text
    用 write 把 demo-consistency/config.txt 改成下面 6 行，内容原样写入：
    host=localhost
    port=9090
    timeout=60
    retries=3
    debug=false
    proxy=http://localhost:3128
    ```
  - Step 2 等待模型回复后，观察状态行和右侧面板；然后输入下面提示词，让模型用一次 edit 完成两处替换：
    ```text
    用一次 edit，把 demo-consistency/demo.txt 的第二行改成 第二行-改A，第三行改成 第三行-改B，两处替换放在同一个 edits 数组里。
    ```
  - Step 3 等待模型回复后，输入下面提示词，新建两个文件：
    ```text
    新建 demo-consistency/tmp1.md，内容 temp1；再新建 demo-consistency/tmp2.md，内容 temp2。
    ```
- 预期结果：
  1. Step 1 后状态行为 `写入 1 文件 +3 −2 · 已读变化 0`；面板增删行数显示 `+3 −2`，写入的文件出现 `config.txt write 1 次 +3 −2`。
  2. Step 2 后状态行为 `写入 2 文件 +5 −4 · 已读变化 0`；面板写入的文件出现 `demo.txt edit 1 次 +2 −2`。
  3. Step 3 后状态行为 `写入 4 文件 +7 −4 · 已读变化 0`；面板写入的文件为 4 个，页脚显示可回滚 4 步。
- 录制提示：每次模型回复后等待约 1 秒，让面板状态与页脚数字刷新再继续。

### 用例 D04 连续多次撤销

- 录制目标：展示面板撤销按钮、终端 `/undo`、后进先出顺序和无可回滚时的提示。
- 前置状态：D03 完成，可回滚 4 步，写入 4 个文件。
- 操作步骤：
  - Step 1 点击右侧面板的 `撤销一步` 按钮，观察 `tmp2.md` 被删除。
  - Step 2 再次点击 `撤销一步`，观察 `tmp1.md` 被删除。
  - Step 3 回到终端输入 `/undo`，观察 `demo.txt` 的第二、三行同时恢复。
  - Step 4 再输入 `/undo`，观察 `config.txt` 恢复为 5 行。
  - Step 5 再输入一次 `/undo`。
  - Step 6 在 PowerShell 中查看目录：
    ```powershell
    Get-ChildItem demo-consistency -Name
    Get-Content demo-consistency\config.txt
    Get-Content demo-consistency\demo.txt
    ```
- 预期结果：
  1. Step 1 后终端出现已回滚 `demo-consistency/tmp2.md` 的提示，状态行变为 `写入 3 文件 +6 −4 · 已读变化 0`。
  2. Step 2 后 `tmp1.md` 被删除，状态行变为 `写入 2 文件 +5 −4 · 已读变化 0`。
  3. Step 3 后提示包含 `已回滚 demo-consistency/demo.txt` 与 `本会话剩余可回滚 1 步`，状态行变为 `写入 1 文件 +3 −2 · 已读变化 0`。
  4. Step 4 后提示包含 `已回滚 demo-consistency/config.txt` 与 `本会话剩余可回滚 0 步`，状态行为 `写入 0 文件 +0 −0 · 已读变化 0`。
  5. Step 5 后提示 `本会话没有可回滚的写入记录。`，文件与状态行不变。
  6. Step 6 看到 `demo-consistency` 下只剩 `config.txt`、`demo.txt`、`handoff.txt`、`notes.md`，两个文件内容回到第二节 Step 5 的初始值。
- 录制提示：前两步用鼠标点面板按钮，后两步在终端输入命令，可以同时展示两个入口；提示文字出现后停顿 1 秒再继续。

### 用例 D05 外部改动与恢复检测

- 录制目标：展示退出后外部修改文件，再用 `-c` 恢复时的检测、提示、确认框和面板状态。
- 前置状态：D04 完成，状态行为 `写入 0 文件 +0 −0 · 已读变化 0`。建议先用 `tools\prepare-demo.ps1` 和 `tools\run-demo.ps1` 另开一段录制，重新执行 D02 读取文件后直接进入本用例，避免上一步的撤销影响读指纹。
- 操作步骤：
  - Step 1 在 Pi 中输入 `/exit` 退出。
  - Step 2 在同一个 PowerShell 窗口、仓库根目录执行下面三处外部改动：
    ```powershell
    $utf8 = New-Object System.Text.UTF8Encoding($false)
    $p = "demo-consistency\handoff.txt"
    [System.IO.File]::WriteAllText($p, ([System.IO.File]::ReadAllText($p, [System.Text.Encoding]::UTF8) -replace "alpha", "bravo"), $utf8)
    $p = "demo-consistency\demo.txt"
    $lines = [System.IO.File]::ReadAllLines($p, [System.Text.Encoding]::UTF8)
    $lines[1] = "外部改"
    [System.IO.File]::WriteAllLines($p, $lines, $utf8)
    Remove-Item demo-consistency\notes.md
    ```
  - Step 3 执行：
    ```powershell
    powershell -NoProfile -ExecutionPolicy Bypass -File tools\run-demo.ps1 -c
    ```
  - Step 4 恢复后先不要输入命令，等待画面稳定。
  - Step 5 出现确认框时选择 `否`。
  - Step 6 在 Pi 中输入 `继续`，等待模型回复。
- 预期结果：
  1. Step 3 恢复后出现警告 `已读文件中有 3 个在磁盘上发生变化，输入 /sync 查看详情。`，状态行显示 `写入 0 文件 +0 −0 · 已读变化 3`。
  2. 右侧面板自动打开，本会话树的读取变化列表显示 `demo-consistency/demo.txt` 已修改、`demo-consistency/handoff.txt` 已修改、`demo-consistency/notes.md` 已删除，一致性进度降到 40%。
  3. 同时出现确认框，内容为 `有 3 个已读文件在磁盘上发生了变化，是否让模型重新读取？`；选择 `否` 后确认框关闭，只保留提示与面板。
  4. Step 6 输入 `继续` 后，本轮对话开始前自动出现一条重读提醒，模型重新读取仍然存在的 `handoff.txt` 与 `demo.txt`，并说明 `notes.md` 已不存在；本轮结束后状态行变为 `写入 0 文件 +0 −0 · 已读变化 1`，面板读取变化只剩 `notes.md` 已删除。
- 录制提示：Step 2 的三处改动可在录制前先演示一遍命令，正式录制时可以直接执行或切到记事本演示后再回到终端；确认框出现后等 1 秒再点 `否`。

### 用例 D06 自动重读之后再执行 /refresh

- 录制目标：展示手动重读有目标和没有目标两种结果。
- 前置状态：D05 完成，状态行为 `写入 0 文件 +0 −0 · 已读变化 1`，`notes.md` 已被删除。
- 操作步骤：
  - Step 1 输入 `/refresh`，等待模型回复。
  - Step 2 在另一个没有关闭的 PowerShell 窗口或同一窗口恢复 `notes.md`：
    ```powershell
    $utf8 = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText("demo-consistency\notes.md", "n1`nn2`nn3`n", $utf8)
    ```
  - Step 3 回到 Pi 输入 `/refresh`。
  - Step 4 观察状态行与面板。
- 预期结果：
  1. Step 1 后终端提示 `已让模型重新读取 1 个变化文件：demo-consistency/notes.md。`，模型回复说明该文件不存在；状态行仍为 `已读变化 1`。
  2. Step 2 后脚本没有输出，文件恢复为三行内容。
  3. Step 3 后重新检测到 `notes.md` 与最初读取的指纹一致，状态行变为 `写入 0 文件 +0 −0 · 已读变化 0`，并提示 `没有需要重新读取的变化文件。`；右侧面板读取变化列表清空。
- 录制提示：Step 2 在另一个 PowerShell 窗口执行时，注意不要关闭原来启动 Pi 的窗口；如果担心录制画面切换，可以提前把 PowerShell 窗口排在屏幕左侧。

### 用例 D07 再次外部改动后的自动提醒

- 录制目标：展示不输入 `/refresh` 时，下一轮对话前扩展自动注入重读提醒。
- 前置状态：D06 完成，状态行为 `写入 0 文件 +0 −0 · 已读变化 0`。
- 操作步骤：
  - Step 1 在 PowerShell 中把 `handoff.txt` 的 `bravo` 改为 `charlie`：
    ```powershell
    $utf8 = New-Object System.Text.UTF8Encoding($false)
    $p = "demo-consistency\handoff.txt"
    [System.IO.File]::WriteAllText($p, ([System.IO.File]::ReadAllText($p, [System.Text.Encoding]::UTF8) -replace "bravo", "charlie"), $utf8)
    ```
  - Step 2 回到 Pi 输入 `继续`，等待模型回复。
- 预期结果：本轮对话开始前，状态行或检测先变为 `已读变化 1`，随后扩展把重读提醒交给模型，模型重新读取 `handoff.txt`，回复中出现 `charlie`；本轮结束后状态行回到 `写入 0 文件 +0 −0 · 已读变化 0`，面板读取变化列表为空。
- 录制提示：Step 2 输入 `继续` 后不要输入 `/refresh`，直接展示自动提醒的注入过程。

### 用例 D08 外部改动后的冲突回滚

- 录制目标：展示回滚前对磁盘内容的校验、拒绝不占步数、确认后写回写入前内容。
- 前置状态：建议用 `tools\prepare-demo.ps1` 重置后重新启动并读取一次 `demo.txt`，或沿用 D05 已重读的会话；此时 `demo.txt` 内容为第一行、外部改、第三行。
- 操作步骤：
  - Step 1 输入下面提示词，让模型一次 edit 改两行：
    ```text
    用一次 edit，把 demo-consistency/demo.txt 的第一行改成 第一行-改，第三行改成 第三行-改，两处替换放在同一个 edits 数组里。
    ```
  - Step 2 等待回复后，在 PowerShell 中把 `demo.txt` 第二行改成 `外部改2`：
    ```powershell
    $utf8 = New-Object System.Text.UTF8Encoding($false)
    $p = "demo-consistency\demo.txt"
    $lines = [System.IO.File]::ReadAllLines($p, [System.Text.Encoding]::UTF8)
    $lines[1] = "外部改2"
    [System.IO.File]::WriteAllLines($p, $lines, $utf8)
    ```
  - Step 3 回到 Pi 输入 `/undo`，确认框出现时选择 `不覆盖`。
  - Step 4 再次输入 `/undo`，确认框出现时选择 `覆盖`。
- 预期结果：
  1. Step 1 后状态行为 `写入 1 文件 +2 −2 · 已读变化 0`；面板写入的文件出现 `demo.txt edit 1 次 +2 −2`，页脚显示可回滚 1 步。
  2. Step 3 出现确认框，内容包含 `demo-consistency/demo.txt 在本次写入后被外部修改` 与 `确认要覆盖回滚吗？`；选择 `不覆盖` 后提示 `已取消回滚。`，文件保持第一行-改、外部改2、第三行-改；再次执行 `/undo` 仍出现同一个确认框。
  3. Step 4 选择 `覆盖` 后提示包含 `已回滚 demo-consistency/demo.txt` 与 `本会话剩余可回滚 0 步`，文件恢复为第一行、外部改、第三行，状态行为 `写入 0 文件 +0 −0 · 已读变化 0`。
- 录制提示：确认框出现后停 1 秒再点选项，让观众看清拒绝与确认的差别。

### 用例 D09 上下文管理终端命令

- 录制目标：展示 `/ctx` 的命名、概览、会话列表、搜索和切换。
- 前置状态：第二节 Step 5 已完成，项目中存在一个含 `橘子汽水` 的备用会话；当前会话为演示会话。
- 操作步骤：
  - Step 1 输入：
    ```text
    /ctx name 课程项目-演示
    ```
  - Step 2 输入 `/ctx`，查看输入框上方的上下文面板；再输入一次 `/ctx` 关闭。
  - Step 3 输入 `/ctx sessions`，在弹出的选择框中选中备用会话并回车。
  - Step 4 输入 `/ctx search 橘子汽水`，查看带匹配片段的结果并回车切换。
  - Step 5 输入 `/ctx` 查看切换后的面板，再执行 `/ctx name 课程项目-演示` 给当前会话命名。
- 预期结果：
  1. Step 1 后提示 `已命名当前会话：课程项目-演示`。
  2. Step 2 的上下文面板显示当前会话 id 与标题、项目路径、读取文件数、写入文件数、已读变化数、可回滚步数、本项目最近会话、上下文包数量与命令提示。
  3. Step 3 的选择框列出本项目会话，当前会话带 `[当前]` 标记，选中后切换并提示 `Resumed session`。
  4. Step 4 的选择框显示匹配片段，选中后切换到匹配会话。
  5. Step 5 的面板标题跟随当前会话名称变化。
- 录制提示：如果只想展示界面而不切换，可在选择框中按 `Esc` 取消；选择框、面板与命令行提示都来自真实运行的扩展。

### 用例 D10 小面板上下文管理卡片

- 录制目标：展示右侧小窗口里的上下文管理卡片，不依赖终端命令完成命名、切换、搜索、导出与导入。
- 前置状态：右侧面板为重启后的新版页面，存在至少两条本项目会话；当前会话名称为 `课程项目-演示`。
- 操作步骤：
  - Step 1 在上下文卡片的会话名称输入框输入 `小面板录制`，按回车或点击 `命名`。
  - Step 2 观察卡片顶部标题、输入框和会话列表第一行的变化。
  - Step 3 在会话列表点击备用会话或其他会话，观察切换结果；再点击回演示会话。
  - Step 4 在搜索输入框输入 `橘子汽水` 后按回车或点击 `搜索`，点击搜索结果里的会话；清空输入框后再点 `搜索` 收起结果。
  - Step 5 在上下文包名称输入框输入 `录制导出`，点击 `导出`。
  - Step 6 点击下方上下文包列表里的 `录制导出`。
  - Step 7 点击卡片标题 `上下文管理` 折叠卡片，再点一次展开。
- 预期结果：
  1. Step 1 后终端提示 `已命名当前会话：小面板录制`，面板顶部显示会话 id 与 `小面板录制`，输入框保留名称。
  2. Step 3 点击非当前会话后终端提示 `Resumed session`，状态行与本会话树按新会话刷新，会话列表第一行的“当前”标记移动。
  3. Step 4 下方出现搜索结果与匹配片段，点击结果可切换；清空关键字后结果收起。
  4. Step 5 后终端提示上下文包已导出，卡片右上角包数量增加，下方出现 `录制导出`。
  5. Step 6 后终端提示 `已导入上下文包 录制导出`，对话区出现以 `上下文交接` 开头的交接内容。
  6. Step 7 卡片折叠与展开正常，卡片内按钮、输入框与原有三个操作按钮同时可见。
- 录制提示：录制时把焦点放在右侧小窗口，动作之间停顿约 1 秒，等待页面 500 毫秒轮询刷新；如果点击没有反应，按第四节检查 Pi 是否在运行以及面板服务是否已重启。

### 用例 D11 跨项目上下文包与跨项目切换

- 录制目标：展示在新项目中导入上下文包，让模型接着上一段上下文继续，并在终端直接切换到另一个项目的会话。
- 前置状态：D10 已导出 `录制导出` 上下文包，且 `%USERPROFILE%\.pi\agent\context-bundles\录制导出.json` 存在；当前 PowerShell 窗口已设置 `DEEPSEEK_API_KEY`。
- 操作步骤：
  - Step 1 在仓库根目录执行，创建旁边的第二个项目并复制扩展：
    ```powershell
    powershell -NoProfile -ExecutionPolicy Bypass -File tools\prepare-other-project.ps1
    ```
  - Step 2 执行下面命令启动第二个项目的 Pi：
    ```powershell
    powershell -NoProfile -ExecutionPolicy Bypass -File tools\run-other-project.ps1
    ```
  - Step 3 如果出现项目信任提示，选择信任；启动后输入 `/ctx`。
  - Step 4 输入 `/ctx import 录制导出`，等待提示后输入 `之前那个项目我们在做什么？`。
  - Step 5 输入 `/ctx all`，在列表里选择一条带 `[pi-hunnu-2026]` 的会话并回车。
  - Step 6 输入 `/ctx` 检查切换后的项目路径，再输入 `/exit` 退出。
- 预期结果：
  1. Step 1 打印第二个项目目录，例如仓库上一级目录下的 `pi-context-other-project`，其中 `.pi\extensions\session-consistency` 已复制。
  2. Step 2 启动的 Pi 加载扩展，没有自动打开右侧小面板，因为第二个项目没有 `tools\consistency-panel.ps1`。
  3. Step 3 的 `/ctx` 面板显示项目路径为第二个项目，上下文包列表包含 `录制导出`。
  4. Step 4 提示 `已导入上下文包 录制导出`，对话区出现上下文交接内容；模型回答时引用原项目的对话结论，例如文件一致性扩展、回滚与重读等内容。
  5. Step 5 切换后回到 `pi-hunnu-2026` 的会话，状态行与面板按该会话恢复；Step 6 的 `/ctx` 显示项目路径为原仓库目录。
- 录制提示：Step 4 的模型回答依赖导入包里的对话内容；如果当前演练会话内容较少，可先在 D02 到 D08 中让模型多回答几轮再导出；`/ctx import` 也可以不带名称，此时出现选择框。

### 补充用例

下面五项作为可选补充片段，按录制时间取舍。

| 用例 | 演示功能 | 操作步骤 | 预期结果 |
|---|---|---|---|
| S01 | 新建文件撤销 | 让模型新建 `demo-consistency/tmp.md`，再输入 `/undo` | 提示已回滚，文件被删除，状态行回到写入前数字 |
| S02 | 空撤销与空重读 | 新会话直接输入 `/undo`，再输入 `/refresh` | 分别提示 `本会话没有可回滚的写入记录。` 与 `没有需要重新读取的变化文件。` |
| S03 | 重载保留本次写入 | 让模型改一次 `demo.txt`，输入 `/reload`，再输入 `/undo` | 重载后状态行仍显示写入 1 文件，撤销仍可使用 |
| S04 | 恢复会话确认框选是 | 退出后修改 `handoff.txt`，执行 `tools\run-demo.ps1 -c`，确认框出现时选择 `是` | 等同于执行一次 `/refresh`，模型自动重读变化文件，状态行回到 0 |
| S05 | 原版对照 | 退出 Pi，把 `.pi\extensions\session-consistency` 改名为 `.pi\extensions\session-consistency.off`，启动 Pi 后观察；结束后改回原名 | 没有状态行与自动面板提示，用于说明功能来自扩展；恢复原名后功能重新出现 |

## 四、常见问题处理

| 现象 | 原因 | 处理方式 |
|---|---|---|
| `git` 不是可识别的命令 | 没有安装 Git 或 PATH 未更新 | 安装 Git for Windows 后重新打开 PowerShell |
| `node` 不是可识别的命令 | 没有安装 Node.js 或 PATH 未更新 | 安装 Node.js 22.19.0 或更新版本后重新打开 PowerShell |
| `npm ci` 失败 | 网络不可达、代理设置或 `package-lock.json` 缺失 | 检查网络与代理；确认执行目录为仓库根目录；重新克隆仓库 |
| 启动时报 `No API key found for the selected model` | 新开的 PowerShell 窗口没有设置 `DEEPSEEK_API_KEY` | 在启动 Pi 的那个窗口重新执行 Step 3 |
| 启动后提示项目未信任 | Pi 首次进入项目目录需要确认 | 按界面提示选择信任或允许 |
| 状态行没有出现 | 没有在仓库根目录启动，或扩展目录被改名 | 确认当前目录为 `pi-hunnu-2026`，且 `.pi\extensions\session-consistency\index.ts` 存在 |
| 右侧小窗口没有打开 | 没有 `tools\consistency-panel.ps1`、不是 TUI 模式，或 `PI_CONSISTENCY_AUTOPANEL=0` | 确认在项目根目录以交互式 TUI 启动；检查环境变量；也可手动执行 `tools\consistency-panel.ps1` |
| 小窗口里没有上下文管理卡片 | 面板服务还是旧版 | 关闭小窗口，结束占用 17321 端口的 `node` 进程，重启 Pi |
| 小窗口按钮点击没有反应 | Pi 已退出，或面板服务未启动 | 检查 Pi 是否仍在运行；重新启动 Pi 让小面板服务拉起 |
| 提示端口 17321 被占用 | 上一次面板服务没有退出 | 执行 `Get-NetTCPConnection -LocalPort 17321 -State Listen` 查找进程，结束该 `node` 进程后重启 Pi |
| `/ctx import` 找不到刚导出的包 | 导出的包在用户目录，不在项目目录 | 检查 `%USERPROFILE%\.pi\agent\context-bundles\` 下是否存在对应的 JSON 文件 |
| `/refresh` 提示当前模式不支持 | Pi 运行在 `-p`、`json` 或 `rpc` 模式 | 改为交互式 TUI 启动 |
| `tools\run-demo.ps1` 提示没有设置密钥 | 当前窗口缺少 `DEEPSEEK_API_KEY` | 按 Step 3 设置后重新运行脚本 |
| `tools\run-other-project.ps1` 提示找不到第二个项目 | 未创建第二个项目 | 先运行 `tools\prepare-other-project.ps1` |
| 第二个项目没有右侧小面板 | 第二个项目没有 `tools\consistency-panel.ps1` | 属于预期，跨项目演示在终端使用 `/ctx` 命令 |

## 五、自动检查脚本说明

`tools\verify-all.mjs` 是本次新增的一键检查脚本，位置在仓库 `tools` 目录，步骤如下：

1. 检查 13 个关键文件是否齐全，包括构建产物 `packages\coding-agent\dist\cli.js`、扩展源码、上下文管理模块、面板脚本、演示脚本与需求文档。
2. 读取 `.pi\extensions\session-consistency\test` 下全部 `.test.ts` 文件，执行 `node --import tsx --test`，并解析输出中的 `tests`、`pass`、`fail` 三个数字，要求测试总数等于通过数且失败数为 0。
3. 分配一个空闲的本地端口，在临时目录中启动 `tools\panel-server.mjs`，然后检查页面包含上下文管理卡片与原有按钮，写入示例状态文件并确认 `/api/state` 原样返回，向 `/api/cmd` 发送带 `payload` 的 `rename` 命令并检查命令文件内容，最后发送非法命令确认返回 HTTP 400。
4. 全部检查通过时脚本退出码为 0；有失败项时退出码为 1，并打印测试末尾输出或错误原因。

该脚本不访问外部网络，也不调用模型接口，可在配置好构建产物后独立重复运行。运行命令：

```powershell
node tools\verify-all.mjs
```

## 六、录制与提交前的收尾

录制完成后按下面顺序收尾：

1. 在 Pi 中执行 `/exit` 退出。
2. 可选：删除第二个项目目录：
   ```powershell
   Remove-Item "..\pi-context-other-project" -Recurse -Force
   ```
3. 演示文件目录 `demo-consistency` 没有纳入仓库版本管理，保留或删除均可；重新录制前执行 `tools\prepare-demo.ps1` 即可恢复固定内容。
4. 确认没有把 `DEEPSEEK_API_KEY` 或 `.env` 文件写进仓库，执行 `git status --short` 检查工作区。
5. 如需向组员提交最新代码，按仓库流程提交并推送到远程 `main`；推送到远程前可执行 `node tools\verify-all.mjs` 确认自动检查通过。
