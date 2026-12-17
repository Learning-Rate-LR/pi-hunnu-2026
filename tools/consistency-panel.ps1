# 启动会话一致性面板（网页版）：拉起本地服务并在屏幕右侧打开一个 Edge 应用窗口。
# 数据来自扩展写的 %TEMP%\pi-session-consistency-state.json，按钮写入同目录的 cmd 文件。
$ErrorActionPreference = "Continue"
$root = Split-Path $PSScriptRoot -Parent
$server = Join-Path $PSScriptRoot "panel-server.mjs"
$port = if ($env:PI_CONSISTENCY_PANEL_PORT) { $env:PI_CONSISTENCY_PANEL_PORT } else { "17321" }
$url = "http://127.0.0.1:$port"

function Test-Panel {
    try {
        $r = Invoke-WebRequest -Uri "$url/api/state" -UseBasicParsing -TimeoutSec 1
        return $r.StatusCode -eq 200
    } catch {
        return $false
    }
}

if (-not (Test-Panel)) {
    $node = (Get-Command node -ErrorAction SilentlyContinue).Source
    if (-not $node) {
        $node = Join-Path $env:ProgramFiles "nodejs\node.exe"
    }
    if (-not (Test-Path -LiteralPath $node)) {
        Write-Host "node.exe not found"
        exit 1
    }
    Start-Process -FilePath $node -ArgumentList @("`"$server`"") -WorkingDirectory $root -WindowStyle Hidden
    for ($i = 0; $i -lt 30; $i++) {
        Start-Sleep -Milliseconds 200
        if (Test-Panel) { break }
    }
}

if (-not (Test-Panel)) {
    Write-Host "panel server failed to start: $url"
    exit 1
}

# 优先用 Edge 的应用模式；没有 Edge 就用默认浏览器
$edge = $null
foreach ($candidate in @(
    (Join-Path ${env:ProgramFiles(x86)} "Microsoft\Edge\Application\msedge.exe"),
    (Join-Path $env:ProgramFiles "Microsoft\Edge\Application\msedge.exe")
)) {
    if ($candidate -and (Test-Path -LiteralPath $candidate)) { $edge = $candidate; break }
}

if ($edge) {
    try {
        Add-Type -AssemblyName System.Windows.Forms
        Add-Type -AssemblyName System.Drawing
        $area = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
        $left = $area.Right - 490
        if ($left -lt 0) { $left = 80 }
        Start-Process -FilePath $edge -ArgumentList @(
            "--app=$url",
            "--window-size=470,1000",
            "--window-position=$left,40",
            "--no-first-run",
            "--no-default-browser-check"
        )
        Write-Host "panel opened at $url"
        exit 0
    } catch {
        Write-Host "edge launch failed, fallback to browser"
    }
}
Start-Process $url
Write-Host "panel opened in default browser: $url"
