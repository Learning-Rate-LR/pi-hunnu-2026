# 在仓库旁边创建一个用于跨项目演示的目录，并复制扩展。
# 用法：powershell -NoProfile -ExecutionPolicy Bypass -File tools\prepare-other-project.ps1
param(
    [string]$ProjectDir = ""
)
$ErrorActionPreference = "Stop"
$repo = Split-Path -Parent $PSScriptRoot
if (-not $ProjectDir) {
    $ProjectDir = Join-Path (Split-Path -Parent $repo) "pi-context-other-project"
}
$ProjectDir = [System.IO.Path]::GetFullPath($ProjectDir)
$extTargetParent = Join-Path $ProjectDir ".pi\extensions"
$extTarget = Join-Path $extTargetParent "session-consistency"
$extSource = Join-Path $repo ".pi\extensions\session-consistency"

New-Item -ItemType Directory -Force -Path $extTargetParent | Out-Null
if (Test-Path -LiteralPath $extTarget) { Remove-Item -LiteralPath $extTarget -Recurse -Force }
Copy-Item -LiteralPath $extSource -Destination $extTarget -Recurse -Force

$utf8 = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText((Join-Path $ProjectDir "notes.md"), "这是第二个项目的笔记，用于演示跨项目上下文导入。`n", $utf8)

Write-Host "第二个项目已准备好：$ProjectDir"
Write-Host "下一步："
Write-Host "  cd `"$ProjectDir`""
Write-Host "  node `"$repo\packages\coding-agent\dist\cli.js`""
Write-Host "首次进入时如果提示信任项目，请选择信任。"
