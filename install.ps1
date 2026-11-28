#Requires -Version 5.1
<#
.SYNOPSIS
    Installs the Shortcut News plugin into a Steam client.

.DESCRIPTION
    Builds the plugin and copies plugin.json, backend/ and .millennium/ into
    <Steam>\millennium\plugins\steam-shortcut-news. A previous install of the
    same plugin is removed first. Steam must be closed while the files are
    replaced.

.PARAMETER SteamPath
    The Steam installation folder. Default: C:\Program Files (x86)\Steam

.PARAMETER Force
    Install even if Steam is running.

.EXAMPLE
    .\install.ps1

.EXAMPLE
    .\install.ps1 -SteamPath 'D:\Steam' -Force
#>
[CmdletBinding()]
param(
    [string]$SteamPath = 'C:\Program Files (x86)\Steam',
    [switch]$Force
)

$ErrorActionPreference = 'Stop'

$PluginName = 'steam-shortcut-news'
$SourceRoot = $PSScriptRoot
if (-not $SourceRoot) {
    $SourceRoot = Split-Path -Parent $MyInvocation.MyCommand.Definition
}

function Write-Step {
    param([string]$Text)
    Write-Host ''
    Write-Host "==> $Text" -ForegroundColor Cyan
}

function Fail {
    param([string]$Text)
    Write-Host ''
    Write-Host "ERROR: $Text" -ForegroundColor Red
    exit 1
}

function Invoke-Pnpm {
    param(
        [string[]]$Arguments,
        [string]$What
    )

    Write-Step $What
    $code = 1
    $message = ''

    Push-Location -LiteralPath $SourceRoot
    try {
        & $pnpm @Arguments
        $code = $LASTEXITCODE
    } catch {
        $code = 1
        $message = $_.Exception.Message
    } finally {
        Pop-Location
    }

    if ($code -ne 0) {
        if ([string]::IsNullOrEmpty($message)) {
            $message = "pnpm exited with code $code"
        }
        Fail "$What failed: $message. Nothing was installed."
    }
}

Write-Host 'Shortcut News installer' -ForegroundColor White
Write-Host "Source:  $SourceRoot"
Write-Host "Steam:   $SteamPath"

if (-not (Test-Path -LiteralPath (Join-Path $SourceRoot 'plugin.json') -PathType Leaf)) {
    Fail "plugin.json was not found next to this script. Run install.ps1 from the root of the steam-shortcut-news repository."
}

$SteamPath = $SteamPath.Trim().TrimEnd([char[]]'\/')
if (-not (Test-Path -LiteralPath $SteamPath -PathType Container)) {
    Fail "Steam was not found at '$SteamPath'. Check the folder or pass the right one, for example -SteamPath 'D:\Steam'. The folder is the one that contains steam.exe."
}

$steamExe = Join-Path $SteamPath 'steam.exe'
if (-not (Test-Path -LiteralPath $steamExe -PathType Leaf)) {
    Write-Host "WARNING: steam.exe was not found in '$SteamPath'. Continuing because the folder exists." -ForegroundColor Yellow
}

$steamRunning = $false
try {
    $steamRunning = @(Get-Process -Name 'steam' -ErrorAction SilentlyContinue).Count -gt 0
} catch {
    $steamRunning = $false
}

if ($steamRunning) {
    if (-not $Force) {
        Write-Host ''
        Write-Host 'Steam is running.' -ForegroundColor Yellow
        Write-Host 'Quit Steam completely (right click the tray icon, choose Exit), then run this script again.'
        Write-Host 'Or pass -Force to copy the plugin files while Steam is open.'
        exit 1
    }
    Write-Host ''
    Write-Host 'WARNING: Steam is running. Installing because -Force was passed.' -ForegroundColor Yellow
}

$pnpmCommand = Get-Command pnpm -ErrorAction SilentlyContinue
if (-not $pnpmCommand) {
    Fail "pnpm was not found. Install Node.js 22 or newer, then run 'npm install -g pnpm'. If you use Corepack, run 'corepack enable pnpm' instead. The plugin was not installed."
}

$pnpm = $pnpmCommand.Source
if ([string]::IsNullOrEmpty($pnpm)) {
    $pnpm = 'pnpm'
}

Invoke-Pnpm -Arguments @('install') -What 'Installing dependencies (pnpm install)'
Invoke-Pnpm -Arguments @('run', 'build') -What 'Building the plugin (pnpm run build)'

Write-Step 'Checking the build output'
$builtEntry = Join-Path $SourceRoot '.millennium\Dist\index.js'
if (-not (Test-Path -LiteralPath $builtEntry -PathType Leaf)) {
    Fail "The build finished but '.millennium\Dist\index.js' is missing. Check the build output above."
}

$millenniumDir = Join-Path $SteamPath 'millennium'
$pluginsDir = Join-Path $millenniumDir 'plugins'
$pluginDir = Join-Path $pluginsDir $PluginName

if (-not (Test-Path -LiteralPath $millenniumDir -PathType Container)) {
    Write-Host ''
    Write-Host "WARNING: Millennium does not look installed in this Steam folder ('millennium' is missing)." -ForegroundColor Yellow
    Write-Host 'The plugin files are copied anyway, but Steam will not load them until Millennium is installed.'
}

Write-Step "Preparing $pluginDir"
try {
    if (Test-Path -LiteralPath $pluginDir) {
        Remove-Item -LiteralPath $pluginDir -Recurse -Force
    }
    if (-not (Test-Path -LiteralPath $pluginsDir -PathType Container)) {
        New-Item -ItemType Directory -Path $pluginsDir -Force | Out-Null
    }
    New-Item -ItemType Directory -Path $pluginDir -Force | Out-Null
} catch [System.UnauthorizedAccessException] {
    Fail "Access denied while writing to '$pluginsDir'. Run PowerShell as Administrator and try again."
} catch {
    Fail "Could not prepare '$pluginDir': $($_.Exception.Message). Close Steam, then try again; if it keeps failing, run PowerShell as Administrator."
}

Write-Step 'Copying the plugin'
$items = @('plugin.json', 'backend', '.millennium', 'README.md', 'LICENSE')
foreach ($item in $items) {
    $source = Join-Path $SourceRoot $item
    if (-not (Test-Path -LiteralPath $source)) {
        Write-Host "  skip $item (not found)" -ForegroundColor DarkGray
        continue
    }
    try {
        Copy-Item -LiteralPath $source -Destination $pluginDir -Recurse -Force
        Write-Host "  copied $item"
    } catch [System.UnauthorizedAccessException] {
        Fail "Access denied while copying '$item' to '$pluginDir'. Run PowerShell as Administrator and try again."
    } catch {
        Fail "Could not copy '$item': $($_.Exception.Message). Close Steam, then try again; if it keeps failing, run PowerShell as Administrator."
    }
}

Write-Step 'Checking the installed files'
$installedEntry = Join-Path $pluginDir '.millennium\Dist\index.js'
if (-not (Test-Path -LiteralPath $installedEntry -PathType Leaf)) {
    Fail "The copy finished but '$installedEntry' is missing, so the plugin would not load. Check that .millennium\Dist was copied."
}
if (-not (Test-Path -LiteralPath (Join-Path $pluginDir 'plugin.json') -PathType Leaf)) {
    Fail "The copy finished but plugin.json is missing from '$pluginDir'."
}

Write-Host ''
Write-Host 'Shortcut News is installed.' -ForegroundColor Green
Write-Host "  $pluginDir"
Write-Host ''
Write-Host 'Next step: restart Steam (quit it completely, then start it again).'
Write-Host 'Then open the Shortcut News panel under Millennium.'
Write-Host 'News work without a key. Achievements need a free Steam Web API key from https://steamcommunity.com/dev/apikey.'
