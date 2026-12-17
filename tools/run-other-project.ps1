# 在第二个项目目录里启动 Pi，用于跨项目上下文演示。
# 先运行 tools\prepare-other-project.ps1 准备目录，并在当前窗口设置 DEEPSEEK_API_KEY。
param(
    [string]$ProjectDir = ""
)
$ErrorActionPreference = "Stop"
$repo = Split-Path -Parent $PSScriptRoot
$cli = Join-Path $repo "packages\coding-agent\dist\cli.js"
if (-not $ProjectDir) {
    $ProjectDir = Join-Path (Split-Path -Parent $repo) "pi-context-other-project"
}
$ProjectDir = [System.IO.Path]::GetFullPath($ProjectDir)

if (-not (Test-Path -LiteralPath (Join-Path $ProjectDir ".pi\extensions\session-consistency\index.ts"))) {
    Write-Host "没有找到第二个项目或扩展：$ProjectDir"
    Write-Host "请先运行 tools\prepare-other-project.ps1"
    exit 1
}
if (-not (Test-Path -LiteralPath $cli)) {
    Write-Host "没有找到构建产物：$cli"
    Write-Host "请先在仓库根目录执行 npm ci --ignore-scripts 和 npm run build:offline"
    exit 1
}
if (-not $env:DEEPSEEK_API_KEY) {
    Write-Host "当前窗口没有设置 DEEPSEEK_API_KEY。"
    Write-Host "请先执行："
    Write-Host '  $env:DEEPSEEK_API_KEY = "你的 DeepSeek API Key"'
    Write-Host '  $env:HTTPS_PROXY = ""; $env:HTTP_PROXY = ""'
    exit 1
}

$env:HTTPS_PROXY = ""
$env:HTTP_PROXY = ""
Set-Location -LiteralPath $ProjectDir
Write-Host "第二个项目：$ProjectDir"
Write-Host "启动 Pi。首次进入时如果提示信任项目，请选择信任。"
node $cli @args
