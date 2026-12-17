# 会话一致性桌面小面板：常驻屏幕右侧，实时显示 Pi 的读写状态，并提供撤销/重读/切换面板三个按钮。
# 与扩展之间只通过两个临时 JSON 文件通信（见 .pi/extensions/session-consistency/bridge.ts）：
#   - 状态：%TEMP%\pi-session-consistency-state.json（扩展写，本脚本读）
#   - 命令：%TEMP%\pi-session-consistency-cmd.json（本脚本写，扩展读）
# 需要 PowerShell 5.1（Windows 自带），文件使用 UTF-8 with BOM 保存以便显示中文。

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$statePath = Join-Path $env:TEMP "pi-session-consistency-state.json"
$cmdPath = Join-Path $env:TEMP "pi-session-consistency-cmd.json"
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

$form = New-Object System.Windows.Forms.Form
$form.FormBorderStyle = "FixedToolWindow"
$form.Text = "会话一致性"
$form.TopMost = $true
$form.BackColor = [System.Drawing.Color]::FromArgb(24, 24, 32)
$form.ForeColor = [System.Drawing.Color]::FromArgb(230, 230, 230)
$form.ClientSize = New-Object System.Drawing.Size(360, 560)
$form.StartPosition = "Manual"
$area = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
$form.Location = New-Object System.Drawing.Point(($area.Right - $form.Width - 12), 80)

function New-Label {
    param([string]$Text, [int]$Top, [int]$Height, [float]$Size = 9, [string]$Font = "Microsoft YaHei UI", [System.Drawing.Color]$Color = [System.Drawing.Color]::FromArgb(230, 230, 230))
    $label = New-Object System.Windows.Forms.Label
    $label.Text = $Text
    $label.AutoSize = $false
    $label.Left = 16
    $label.Top = $Top
    $label.Width = 328
    $label.Height = $Height
    $label.Font = New-Object System.Drawing.Font($Font, $Size)
    $label.ForeColor = $Color
    $label.BackColor = [System.Drawing.Color]::Transparent
    $form.Controls.Add($label)
    return $label
}

$lblMascot = New-Label "   /\_/\`n  ( o.o )`n   > ^ <`n`n  等待 Pi 启动…" 8 148 16 "Consolas" ([System.Drawing.Color]::FromArgb(255, 214, 120))
$lblMascot.TextAlign = "TopLeft"

$lblStatus = New-Label "写入 0 文件 +0 −0 · 已读变化 0" 158 24 10
$lblStatus.ForeColor = [System.Drawing.Color]::FromArgb(140, 220, 160)

$lblReadsTitle = New-Label "已读变化" 186 20 9
$lblReadsTitle.ForeColor = [System.Drawing.Color]::FromArgb(150, 160, 200)
$lblReads = New-Label "（无）" 206 62 9

$lblWritesTitle = New-Label "本会话写入" 274 20 9
$lblWritesTitle.ForeColor = [System.Drawing.Color]::FromArgb(150, 160, 200)
$lblWrites = New-Label "（无）" 294 94 9

$lblMessage = New-Label "" 396 44 8
$lblMessage.ForeColor = [System.Drawing.Color]::FromArgb(190, 190, 190)

function New-Button {
    param([string]$Text, [int]$Left, [int]$Top, [int]$Width, [scriptblock]$OnClick)
    $button = New-Object System.Windows.Forms.Button
    $button.Text = $Text
    $button.Left = $Left
    $button.Top = $Top
    $button.Width = $Width
    $button.Height = 34
    $button.FlatStyle = "Flat"
    $button.FlatAppearance.BorderColor = [System.Drawing.Color]::FromArgb(90, 100, 160)
    $button.BackColor = [System.Drawing.Color]::FromArgb(48, 52, 84)
    $button.ForeColor = [System.Drawing.Color]::FromArgb(235, 235, 245)
    $button.Font = New-Object System.Drawing.Font("Microsoft YaHei UI", 9)
    $button.Add_Click($OnClick)
    $form.Controls.Add($button)
    return $button
}

function Send-Command {
    param([string]$Command)
    $payload = @{ seq = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); command = $Command } | ConvertTo-Json -Compress
    try {
        [System.IO.File]::WriteAllText($cmdPath, $payload, $utf8NoBom)
        $lblMessage.Text = "已发送：$Command"
    } catch {
        $lblMessage.Text = "命令发送失败：$($_.Exception.Message)"
    }
}

New-Button "撤销一步 (Ctrl+U)" 16 452 160 { Send-Command "undo" } | Out-Null
New-Button "重读变化 (F5)" 186 452 158 { Send-Command "refresh" } | Out-Null
New-Button "面板 /sync" 16 494 160 { Send-Command "toggle" } | Out-Null
New-Button "关闭面板" 186 494 158 { $form.Close() } | Out-Null

function Read-State {
    try {
        if (-not (Test-Path -LiteralPath $statePath)) { return $null }
        $raw = [System.IO.File]::ReadAllText($statePath, [System.Text.Encoding]::UTF8)
        if ([string]::IsNullOrWhiteSpace($raw)) { return $null }
        return $raw | ConvertFrom-Json
    } catch {
        return $null
    }
}

function Update-Panel {
    $state = Read-State
    if ($null -eq $state) {
        $lblMascot.Text = "   /\_/\`n  ( -.- )`n   > ^ <`n`n  等待 Pi 启动…"
        return
    }
    $changed = @($state.drift).Count
    $writes = @($state.writes).Count
    $stale = [int]$state.staleReads
    $undoable = [int]$state.undoable

    if ($stale -gt 0) {
        $lblMascot.Text = "   /\_/\`n  ( o.o )?`n   > ^ <`n`n  有 $stale 个已读文件变了！"
        $lblMascot.ForeColor = [System.Drawing.Color]::FromArgb(255, 150, 120)
    } elseif ($writes -gt 0) {
        $lblMascot.Text = "   /\_/\`n  ( ^.^ )`n   > ^ <`n`n  记着 $writes 个写入，可撤 $undoable 步"
        $lblMascot.ForeColor = [System.Drawing.Color]::FromArgb(255, 214, 120)
    } else {
        $lblMascot.Text = "   /\_/\`n  ( -.- )`n   > ^ <`n`n  一切正常"
        $lblMascot.ForeColor = [System.Drawing.Color]::FromArgb(140, 220, 160)
    }

    $lblStatus.Text = [string]$state.status

    if ($changed -gt 0) {
        $lines = @()
        foreach ($item in $state.drift) {
            $label = if ($item.kind -eq "read-deleted") { "已删除" } else { "已修改" }
            $time = ""
            try { $time = ("{0:HH:mm}" -f [DateTimeOffset]::FromUnixTimeMilliseconds([long]$item.readAt).LocalDateTime) + " 读取" } catch { }
            $lines += "$($item.path)  [$label]  $time"
        }
        $lblReads.Text = ($lines -join "`n")
    } else {
        $lblReads.Text = "（无）"
    }

    if ($writes -gt 0) {
        $lines = @()
        foreach ($record in $state.writes) {
            $suffix = if ([int]$record.failures -gt 0) { "  失败 $($record.failures) 次" } else { "" }
            $lines += "$($record.path)  $($record.tool) $($record.calls) 次  +$($record.added) −$($record.removed)$suffix"
        }
        $lblWrites.Text = ($lines -join "`n")
    } else {
        $lblWrites.Text = "（无）"
    }

    if ($state.lastMessage) { $lblMessage.Text = [string]$state.lastMessage }
}

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 500
$timer.Add_Tick({ Update-Panel })
$timer.Start()
Update-Panel

[void]$form.ShowDialog()
