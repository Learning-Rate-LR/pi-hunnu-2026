# 重置演示文件 demo-consistency：四个文件的初始内容固定，便于每次演示从同一状态开始。
$ErrorActionPreference = "Stop"
$repo = Split-Path -Parent $PSScriptRoot
$demo = Join-Path $repo "demo-consistency"
New-Item -ItemType Directory -Force -Path $demo | Out-Null
$utf8 = New-Object System.Text.UTF8Encoding($false)

[System.IO.File]::WriteAllText((Join-Path $demo "handoff.txt"), "交接单：把 demo 的超时时间从 30 秒改成 60 秒`n启动命令：npm run demo -- --profile alpha`n", $utf8)
[System.IO.File]::WriteAllText((Join-Path $demo "demo.txt"), "第一行`n第二行`n第三行`n", $utf8)
[System.IO.File]::WriteAllText((Join-Path $demo "notes.md"), "n1`nn2`nn3`n", $utf8)
[System.IO.File]::WriteAllText((Join-Path $demo "config.txt"), "host=localhost`nport=8080`ntimeout=30`nretries=3`ndebug=false`n", $utf8)

foreach ($name in @("tmp1.md", "tmp2.md", "tmp.md")) {
    $path = Join-Path $demo $name
    if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Force }
}

Write-Host "演示文件已重置：$demo"
Write-Host "包含 handoff.txt、demo.txt、notes.md、config.txt"
