# 在仓库根目录启动 Pi 演示。传入 -c 时恢复上一次会话。
# 运行前需要在当前 PowerShell 窗口设置 DEEPSEEK_API_KEY。
$ErrorActionPreference = "Stop"
$repo = Split-Path -Parent $PSScriptRoot
$cli = Join-Path $repo "packages\coding-agent\dist\cli.js"
$panelLauncher = Join-Path $repo "tools\consistency-panel.ps1"

if (-not (Test-Path -LiteralPath $cli)) {
    Write-Host "没有找到 $cli"
    Write-Host "请先在仓库根目录执行："
    Write-Host "  npm ci --ignore-scripts"
    Write-Host "  npm run build:offline"
    exit 1
}

if (-not $env:DEEPSEEK_API_KEY) {
    Write-Host "当前窗口没有设置 DEEPSEEK_API_KEY。"
    Write-Host "请先执行："
    Write-Host '  $env:DEEPSEEK_API_KEY = "你的 DeepSeek API Key"'
    Write-Host '  $env:HTTPS_PROXY = ""; $env:HTTP_PROXY = ""'
    Write-Host "然后重新运行本脚本。"
    exit 1
}

$env:HTTPS_PROXY = ""
$env:HTTP_PROXY = ""
Set-Location -LiteralPath $repo
if (-not (Test-Path -LiteralPath (Join-Path $repo "demo-consistency"))) {
    Write-Host "提示：还没有 demo-consistency 目录，可以先运行 tools\prepare-demo.ps1"
}
if (-not (Test-Path -LiteralPath $panelLauncher)) {
    Write-Host "提示：没有找到 tools\consistency-panel.ps1，右侧小面板不会自动打开"
}

foreach ($name in @("pi-session-consistency-state.json", "pi-session-consistency-cmd.json")) {
    $path = Join-Path $env:TEMP $name
    if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Force -ErrorAction SilentlyContinue }
}

Write-Host "仓库：$repo"
Write-Host "启动 Pi。右侧小面板由扩展自动打开。"
node $cli @args
