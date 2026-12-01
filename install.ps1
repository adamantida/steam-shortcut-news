#Requires -Version 5.1
<#
.SYNOPSIS
    Installs the Shortcut News plugin into a Steam client.

.DESCRIPTION
    Builds the plugin, stages plugin.json, backend/, .millennium/, README.md and
    LICENSE in <Steam>\millennium\plugins\steam-shortcut-news.new, then swaps that
    folder into <Steam>\millennium\plugins\steam-shortcut-news. The previous
    install is kept as steam-shortcut-news.old and restored if the swap or the
    verification fails. Steam must be closed while the files are replaced.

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
$stageDir = Join-Path $pluginsDir ($PluginName + '.new')
$backupDir = Join-Path $pluginsDir ($PluginName + '.old')

function Remove-StagedCopy {
    if (-not (Test-Path -LiteralPath $stageDir)) {
        return
    }
    try {
        Remove-Item -LiteralPath $stageDir -Recurse -Force
    } catch {
        Write-Host "WARNING: the staged copy at '$stageDir' could not be removed: $($_.Exception.Message)" -ForegroundColor Yellow
    }
}

function Restore-PreviousInstall {
    param([string]$Reason)

    Remove-StagedCopy
    $problems = @()

    if ($script:newInstallPromoted -and (Test-Path -LiteralPath $pluginDir)) {
        try {
            Remove-Item -LiteralPath $pluginDir -Recurse -Force
        } catch {
            $problems += "the incomplete new install at '$pluginDir' could not be removed ($($_.Exception.Message))"
        }
    }

    if (Test-Path -LiteralPath $backupDir) {
        if (-not (Test-Path -LiteralPath $pluginDir)) {
            try {
                Move-Item -LiteralPath $backupDir -Destination $pluginDir
            } catch {
                $problems += "the rollback copy could not be moved back ($($_.Exception.Message))"
            }
        } elseif ($script:previousInstallMoved) {
            $problems += "'$pluginDir' still exists, so the rollback copy could not be moved back"
        }
    } elseif ($script:previousInstallMoved) {
        $problems += "the rollback copy at '$backupDir' is missing"
    }

    # A failed Move-Item can leave an empty .old behind. It holds nothing, so
    # remove it rather than confusing the next run; a non-empty one is left alone
    # (the problems branch above already reports a real rollback failure).
    if ($problems.Count -eq 0 -and -not $script:previousInstallMoved -and (Test-Path -LiteralPath $backupDir)) {
        $leftover = @(Get-ChildItem -LiteralPath $backupDir -Force -ErrorAction SilentlyContinue)
        if ($leftover.Count -eq 0) {
            try {
                Remove-Item -LiteralPath $backupDir -Force
            } catch {
                Write-Host "WARNING: the empty rollback folder '$backupDir' could not be removed: $($_.Exception.Message)" -ForegroundColor Yellow
            }
        }
    }

    if ($problems.Count -gt 0) {
        Fail "$Reason The previous install was not restored automatically: $($problems -join '; '). Do not delete '$backupDir'; copy it back to '$pluginDir' by hand, or run this script as Administrator."
    }
    Fail "$Reason The previous install, if any, is unchanged and the staged copy was removed."
}

if (-not (Test-Path -LiteralPath $millenniumDir -PathType Container)) {
    Write-Host ''
    Write-Host "WARNING: Millennium does not look installed in this Steam folder ('millennium' is missing)." -ForegroundColor Yellow
    Write-Host 'The plugin files are copied anyway, but Steam will not load them until Millennium is installed.'
}

# A crashed earlier run can leave a backup with no live plugin; restore it first
# so a failure from here on still leaves a working install.
if ((-not (Test-Path -LiteralPath $pluginDir)) -and (Test-Path -LiteralPath $backupDir)) {
    try {
        Move-Item -LiteralPath $backupDir -Destination $pluginDir
        Write-Host "  restored the previous install left at '$backupDir'" -ForegroundColor Yellow
    } catch {
        Remove-StagedCopy
        Fail "Could not restore the previous install from '$backupDir': $($_.Exception.Message). Close Steam, then try again; if it keeps failing, run PowerShell as Administrator."
    }
}

Write-Step "Staging the new install in $stageDir"
try {
    if (-not (Test-Path -LiteralPath $pluginsDir -PathType Container)) {
        New-Item -ItemType Directory -Path $pluginsDir -Force | Out-Null
    }
    if (Test-Path -LiteralPath $stageDir) {
        Remove-Item -LiteralPath $stageDir -Recurse -Force
    }
    New-Item -ItemType Directory -Path $stageDir -Force | Out-Null
} catch [System.UnauthorizedAccessException] {
    Remove-StagedCopy
    Fail "Access denied while writing to '$pluginsDir'. Run PowerShell as Administrator and try again. The previous install was left untouched."
} catch {
    Remove-StagedCopy
    Fail "Could not prepare '$stageDir': $($_.Exception.Message). Close Steam, then try again; if it keeps failing, run PowerShell as Administrator. The previous install was left untouched."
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
        Copy-Item -LiteralPath $source -Destination $stageDir -Recurse -Force
        Write-Host "  copied $item"
    } catch [System.UnauthorizedAccessException] {
        Remove-StagedCopy
        Fail "Access denied while copying '$item' to '$stageDir'. Run PowerShell as Administrator and try again. The previous install was left untouched."
    } catch {
        Remove-StagedCopy
        Fail "Could not copy '$item': $($_.Exception.Message). Close Steam, then try again; if it keeps failing, run PowerShell as Administrator. The previous install was left untouched."
    }
}

# The overlay folder ships the built DLLs and the bundled sound presets; the Rust
# source and cargo target directory must not be copied into the Steam plugin.
$overlaySource = Join-Path $SourceRoot 'overlay'
$overlayDll = Join-Path $overlaySource 'shortcut_news_overlay.dll'
$overlayLoader = Join-Path $overlaySource 'dxgi.dll'
$overlaySounds = Join-Path $overlaySource 'sounds'
$soundPresets = @(Get-ChildItem -LiteralPath $overlaySounds -Filter '*.wav' -File -ErrorAction SilentlyContinue)
if ((Test-Path -LiteralPath $overlayDll -PathType Leaf) -and $soundPresets.Count -gt 0) {
    $overlayStage = Join-Path $stageDir 'overlay'
    $soundStage = Join-Path $overlayStage 'sounds'
    New-Item -ItemType Directory -Path $soundStage -Force | Out-Null
    Copy-Item -LiteralPath $overlayDll -Destination $overlayStage -Force
    foreach ($preset in $soundPresets) {
        Copy-Item -LiteralPath $preset.FullName -Destination $soundStage -Force
    }
    if (Test-Path -LiteralPath $overlayLoader -PathType Leaf) {
        Copy-Item -LiteralPath $overlayLoader -Destination $overlayStage -Force
        Write-Host "  copied overlay (overlay DLL, dxgi loader and $($soundPresets.Count) sounds)"
    } else {
        Write-Host '  WARNING: overlay\dxgi.dll is missing, so RUNE/CODEX games will not get the in-game overlay.' -ForegroundColor Yellow
        Write-Host '           Build it with: cargo build --workspace --manifest-path overlay/Cargo.toml --release'
        Write-Host '           then copy overlay\target\release\dxgi.dll into overlay\.'
    }
} else {
    Write-Host '  skip overlay (build it first with: cargo build --workspace --manifest-path overlay/Cargo.toml --release; copy both DLLs into overlay/; keep overlay/sounds/*.wav)' -ForegroundColor DarkGray
}

Write-Step 'Checking the staged files'
$stagedManifest = Join-Path $stageDir 'plugin.json'
$stagedEntry = Join-Path $stageDir '.millennium\Dist\index.js'
if (-not (Test-Path -LiteralPath $stagedManifest -PathType Leaf)) {
    Remove-StagedCopy
    Fail "plugin.json is missing from '$stageDir', so the plugin would not load. The previous install was left untouched."
}
if (-not (Test-Path -LiteralPath $stagedEntry -PathType Leaf)) {
    Remove-StagedCopy
    Fail "'$stagedEntry' is missing from the staged copy, so the plugin would not load. Check that .millennium\Dist was built and copied. The previous install was left untouched."
}

Write-Step 'Swapping in the new install'
$script:previousInstallMoved = $false
$script:newInstallPromoted = $false

try {
    if (Test-Path -LiteralPath $pluginDir) {
        if (Test-Path -LiteralPath $backupDir) {
            Remove-Item -LiteralPath $backupDir -Recurse -Force
        }
        Move-Item -LiteralPath $pluginDir -Destination $backupDir
        $script:previousInstallMoved = $true
        Write-Host "  kept the previous install as '$backupDir'"
    }
    Move-Item -LiteralPath $stageDir -Destination $pluginDir
    $script:newInstallPromoted = $true
} catch [System.UnauthorizedAccessException] {
    Restore-PreviousInstall "Access denied while replacing '$pluginDir'. Run PowerShell as Administrator and try again."
} catch {
    Restore-PreviousInstall "Could not replace '$pluginDir': $($_.Exception.Message). Close Steam, then try again; if it keeps failing, run PowerShell as Administrator."
}

Write-Step 'Checking the installed files'
$installedManifest = Join-Path $pluginDir 'plugin.json'
$installedEntry = Join-Path $pluginDir '.millennium\Dist\index.js'
if (-not (Test-Path -LiteralPath $installedManifest -PathType Leaf)) {
    Restore-PreviousInstall "The swap finished but plugin.json is missing from '$pluginDir'."
}
if (-not (Test-Path -LiteralPath $installedEntry -PathType Leaf)) {
    Restore-PreviousInstall "The swap finished but '$installedEntry' is missing, so the plugin would not load."
}

# The rollback copy is only deleted once the new install has been verified.
if (Test-Path -LiteralPath $backupDir) {
    try {
        Remove-Item -LiteralPath $backupDir -Recurse -Force
        Write-Host '  removed the rollback copy'
    } catch {
        Write-Host "WARNING: the plugin is installed, but the rollback copy at '$backupDir' could not be removed. Delete it by hand after checking that the plugin works." -ForegroundColor Yellow
    }
}

Write-Host ''
Write-Host 'Shortcut News is installed.' -ForegroundColor Green
Write-Host "  $pluginDir"
Write-Host ''
Write-Host 'Next step: restart Steam (quit it completely, then start it again).'
Write-Host 'Then open the Shortcut News panel under Millennium.'
Write-Host 'News work without a key. Achievements need a free Steam Web API key from https://steamcommunity.com/dev/apikey.'
