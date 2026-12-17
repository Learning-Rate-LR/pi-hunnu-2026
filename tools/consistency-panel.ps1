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
        Add-Type @"
using System;
using System.Runtime.InteropServices;
public class PanelWin32 {
  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h, int x, int y, int w, int t, bool repaint);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
}
"@
        $area = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
        $w = 480; $h = 600
        $left = $area.Right - $w - 14
        if ($left -lt 0) { $left = 80 }
        # 已经有面板窗口时不再开新窗口，只把它摆回原位
        $existing = Get-Process msedge -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -like "*会话*" } | Select-Object -First 1
        if ($existing) {
            [PanelWin32]::MoveWindow($existing.MainWindowHandle, $left, 50, $w, $h, $true) | Out-Null
            [PanelWin32]::SetForegroundWindow($existing.MainWindowHandle) | Out-Null
            Write-Host "panel already open at $url"
            exit 0
        }
        Start-Process -FilePath $edge -ArgumentList @(
            "--app=$url",
            "--window-size=$w,$h",
            "--window-position=$left,50",
            "--no-first-run",
            "--no-default-browser-check"
        )
        # Edge 的应用窗口有最小尺寸限制，--window-size 可能被放大；这里再用 Win32 把它压回小面板尺寸
        $win = $null
        for ($i = 0; $i -lt 40; $i++) {
            Start-Sleep -Milliseconds 250
            $win = Get-Process msedge -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -like "*会话*" -or $_.MainWindowTitle -like "*127.0.0.1*" } | Select-Object -First 1
            if ($win -and $win.MainWindowTitle -like "*会话*") { break }
        }
        if ($win) {
            [PanelWin32]::MoveWindow($win.MainWindowHandle, $left, 50, $w, $h, $true) | Out-Null
            Start-Sleep -Milliseconds 600
            [PanelWin32]::MoveWindow($win.MainWindowHandle, $left, 50, $w, $h, $true) | Out-Null
            [PanelWin32]::SetForegroundWindow($win.MainWindowHandle) | Out-Null
        }
        Write-Host "panel opened at $url"
        exit 0
    } catch {
        Write-Host "edge launch failed, fallback to browser"
    }
}
Start-Process $url
Write-Host "panel opened in default browser: $url"
