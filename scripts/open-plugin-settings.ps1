#Requires -Version 5.1
<#
.SYNOPSIS
    Restarts Steam (optional) and opens Millennium -> Plugins -> Shortcut News -> Configure.

.DESCRIPTION
    After install.ps1 replaces the plugin folder the client keeps the old bundle in
    memory, so the settings panel has to be reopened after a Steam restart. This
    script does both: it shuts Steam down, starts it again, waits for the main
    window, then clicks through the menu and leaves the plugin settings panel open.

    The clicks are computed relative to the Steam client area and scaled from the
    1620x899 layout the anchors were measured on. Steam's UI is responsive rather
    than proportional, so a heavily resized window can put a click a few pixels
    off; run with -NoRestart -Screenshot to check where it landed.

.PARAMETER SteamPath
    Steam installation folder. Default: C:\Program Files (x86)\Steam

.PARAMETER NoRestart
    Do not touch the running client; only navigate it.

.PARAMETER Screenshot
    Optional PNG path; the client area is captured once the panel is open.

.EXAMPLE
    .\scripts\open-plugin-settings.ps1

.EXAMPLE
    .\scripts\open-plugin-settings.ps1 -NoRestart -Screenshot build\panel.png
#>
[CmdletBinding()]
param(
    [string]$SteamPath = 'C:\Program Files (x86)\Steam',
    [switch]$NoRestart,
    [string]$Screenshot = '',
    [int]$ReadySeconds = 15
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

Add-Type @"
using System;
using System.Runtime.InteropServices;
public struct SCN_RECT { public int Left; public int Top; public int Right; public int Bottom; }
public struct SCN_POINT { public int X; public int Y; }
public class SCNUi {
    [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr hWnd, out SCN_RECT rect);
    [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr hWnd, ref SCN_POINT point);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int cmd);
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);
}
"@

function Write-Step {
    param([string]$Text)
    Write-Host ''
    Write-Host "==> $Text" -ForegroundColor Cyan
}

function Get-SteamWindow {
    foreach ($process in Get-Process steamwebhelper -ErrorAction SilentlyContinue) {
        if ($process.MainWindowHandle -ne [IntPtr]::Zero -and $process.MainWindowTitle -eq 'Steam') {
            return $process
        }
    }
    return $null
}

function Wait-SteamWindow {
    param([int]$Seconds = 120)
    $deadline = (Get-Date).AddSeconds($Seconds)
    while ((Get-Date) -lt $deadline) {
        $process = Get-SteamWindow
        if ($process) { return $process }
        Start-Sleep -Milliseconds 500
    }
    throw 'the Steam main window did not appear'
}

function Click-Client {
    param([IntPtr]$Handle, [int]$X, [int]$Y, [int]$Pause = 700)
    $origin = New-Object SCN_POINT
    [void][SCNUi]::ClientToScreen($Handle, [ref]$origin)
    [void][SCNUi]::SetCursorPos(($origin.X + $X), ($origin.Y + $Y))
    Start-Sleep -Milliseconds 120
    [SCNUi]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 80
    [SCNUi]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds $Pause
}

function Test-PanelOpen {
    param([IntPtr]$Handle, [int]$ClientWidth)
    $origin = New-Object SCN_POINT
    [void][SCNUi]::ClientToScreen($Handle, [ref]$origin)
    $x = $origin.X + $ClientWidth - 330
    $y = $origin.Y + 68
    $probe = New-Object System.Drawing.Bitmap 220, 30
    $graphics = [System.Drawing.Graphics]::FromImage($probe)
    $graphics.CopyFromScreen($x, $y, 0, 0, (New-Object System.Drawing.Size 220, 30))
    $bright = 0
    for ($py = 0; $py -lt 30; $py++) {
        for ($px = 0; $px -lt 220; $px++) {
            $pixel = $probe.GetPixel($px, $py)
            if (($pixel.R + $pixel.G + $pixel.B) -gt 450) { $bright++ }
        }
    }
    $graphics.Dispose()
    $probe.Dispose()
    return ($bright -gt 25)
}

if (-not $NoRestart) {
    Write-Step 'Restarting Steam'
    $steam = Join-Path $SteamPath 'steam.exe'
    if (-not (Test-Path -LiteralPath $steam)) {
        throw "steam.exe not found at $steam"
    }
    & $steam -shutdown | Out-Null
    $deadline = (Get-Date).AddSeconds(40)
    while ((Get-Date) -lt $deadline -and (Get-Process steam -ErrorAction SilentlyContinue)) {
        Start-Sleep -Milliseconds 500
    }
    if (Get-Process steam -ErrorAction SilentlyContinue) {
        throw 'Steam did not shut down; close it manually and rerun with -NoRestart'
    }
    Start-Process -FilePath $steam -ArgumentList '-silent'
    Start-Sleep -Seconds 4
}

Write-Step 'Waiting for the Steam window'
$steamProcess = Wait-SteamWindow
$hwnd = $steamProcess.MainWindowHandle
[void][SCNUi]::ShowWindow($hwnd, 9)
[void][SCNUi]::ShowWindow($hwnd, 5)
[void][SCNUi]::SetForegroundWindow($hwnd)
# A cold start shows the window before the CEF UI is interactive; clicks sent
# during that window are swallowed, which is why the first version of this
# script ended up on the store page.
Write-Step "Waiting $ReadySeconds s for the client UI"
Start-Sleep -Seconds $ReadySeconds

$rect = New-Object SCN_RECT
[void][SCNUi]::GetClientRect($hwnd, [ref]$rect)
$width = $rect.Right - $rect.Left
$height = $rect.Bottom - $rect.Top
if ($width -lt 640 -or $height -lt 480) {
    throw ("the Steam client area is too small: {0}x{1}" -f $width, $height)
}
$scaleX = $width / 1620.0
$scaleY = $height / 899.0

function Anchor {
    param([double]$X, [double]$Y)
    return @([int]($X * $script:scaleX), [int]($Y * $script:scaleY))
}

Write-Step 'Opening Millennium settings'
Click-Client $hwnd 20 10 900
$point = Anchor 74 245
Click-Client $hwnd $point[0] $point[1] 2500

Write-Step 'Opening the Plugins page'
$point = Anchor 74 283
Click-Client $hwnd $point[0] $point[1] 1800

Write-Step 'Opening Shortcut News settings'
# Steam's first click after a popup menu opens is sometimes swallowed while the
# popup takes focus, so the menu is reopened and the item clicked again. The
# white panel header is a reliable witness that it worked.
$opened = $false
for ($attempt = 1; $attempt -le 3 -and -not $opened; $attempt++) {
    $arrow = Anchor 1558 433
    Click-Client $hwnd $arrow[0] $arrow[1] 1700
    $configure = Anchor 1392 544
    Click-Client $hwnd $configure[0] $configure[1] 1500
    $opened = Test-PanelOpen $hwnd $width
    if (-not $opened) {
        Write-Host ("attempt {0} did not open the panel" -f $attempt) -ForegroundColor DarkYellow
    }
}
if (-not $opened) {
    throw 'the Shortcut News panel did not open; rerun with -NoRestart and check the click anchors'
}

if ($Screenshot) {
    Write-Step "Capturing the client to $Screenshot"
    $origin = New-Object SCN_POINT
    [void][SCNUi]::ClientToScreen($hwnd, [ref]$origin)
    $bitmap = New-Object System.Drawing.Bitmap $width, $height
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    $graphics.CopyFromScreen($origin.X, $origin.Y, 0, 0, (New-Object System.Drawing.Size $width, $height))
    $bitmap.Save((Join-Path (Get-Location) $Screenshot), [System.Drawing.Imaging.ImageFormat]::Png)
    $graphics.Dispose()
    $bitmap.Dispose()
}

Write-Host ''
Write-Host 'Shortcut News settings should be open.' -ForegroundColor Green
Write-Host 'If it is not, rerun with -NoRestart and check the click anchors.' -ForegroundColor DarkGray
