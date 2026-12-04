#Requires -Version 5.1
<#
.SYNOPSIS
    Installs the Shortcut News plugin into a Steam client.

.DESCRIPTION
    Builds the plugin, stages it outside Millennium's plugin scan path and swaps
    it into <Steam>\millennium\plugins\steam-shortcut-news.

    Millennium loads every folder in <Steam>\millennium\plugins as a plugin, and
    a second steam-shortcut-news* folder there makes Steam fail to start (the
    0.7.3 incident). Nothing this script creates for its own bookkeeping lives
    in that folder:

      staging   %TEMP%\shcut-news-install-<pid>         (outside Steam)
      swap      <Steam>\millennium\.scn-swap            (plugin folder's volume)
      rollback  <Steam>\millennium\.scn-old             (plugin folder's volume)
      backup    %APPDATA%\shcut-news\backup\<version>   (plugin data root)

    A move across volumes is a copy and a delete, not a rename, so the verified
    staged copy is first placed in .scn-swap on the plugin folder's own volume.
    The swap is then two same-volume renames: the previous install is parked in
    .scn-old and the swap copy is renamed into place. The previous install is
    also copied to the plugin data root before the rename. On any failure it is
    restored from .scn-old (or from that backup) and the working copies are
    deleted. Both copies are deleted only after the new install passes the
    checks, and a run that was interrupted is put back in order by the next run.

    The installer refuses to start when <Steam>\millennium\plugins already holds
    more than one steam-shortcut-news* folder, or a single one under a different
    name, and prints the exact paths.

    With -Uninstall it removes only that one plugin folder and keeps the
    plugin's data root %APPDATA%\shcut-news (the sound library, the achievement
    copies and the saved versions); -PurgeData deletes that folder too. It never
    touches a game folder: the per-game overlay files are removed from the panel.

    Steam must be closed while the files are replaced or removed.

.PARAMETER SteamPath
    The Steam installation folder. Default: C:\Program Files (x86)\Steam

.PARAMETER Force
    Install or uninstall even if Steam is running.

.PARAMETER DryRun
    Print every path and every action without changing anything. Works while
    Steam is running, does not build the plugin and needs no build output. Exit
    code 1 means a real run would stop at the same point.

.PARAMETER Uninstall
    Remove the installed plugin instead of installing it. Only
    <Steam>\millennium\plugins\steam-shortcut-news is deleted; per-game overlay
    files and game folders are left alone. The data root %APPDATA%\shcut-news is
    kept.

.PARAMETER PurgeData
    With -Uninstall, also delete %APPDATA%\shcut-news (the sound library,
    achievement copies and saved versions). Only valid with -Uninstall.

.EXAMPLE
    .\install.ps1

.EXAMPLE
    .\install.ps1 -SteamPath 'D:\Steam' -Force

.EXAMPLE
    .\install.ps1 -DryRun

.EXAMPLE
    .\install.ps1 -Uninstall -PurgeData
#>
[CmdletBinding()]
param(
    [string]$SteamPath = 'C:\Program Files (x86)\Steam',
    [switch]$Force,
    [switch]$DryRun,
    [switch]$Uninstall,
    [switch]$PurgeData
)

$ErrorActionPreference = 'Stop'

$PluginName = 'steam-shortcut-news'
$SourceRoot = $PSScriptRoot
if (-not $SourceRoot) {
    $SourceRoot = Split-Path -Parent $MyInvocation.MyCommand.Definition
}

$script:DryRunMode = $DryRun.IsPresent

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

function Write-Planned {
    param([string]$Text)
    Write-Host "  would $Text" -ForegroundColor DarkGray
}

if ($PurgeData -and (-not $Uninstall)) {
    Fail '-PurgeData only applies with -Uninstall. Nothing was changed.'
}

function Invoke-Pnpm {
    param(
        [string[]]$Arguments,
        [string]$What,
        [string]$Hint = ''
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
        $hintText = ''
        if (-not [string]::IsNullOrEmpty($Hint)) {
            $hintText = " $Hint"
        }
        Fail "$What failed: $message.$hintText Nothing was installed."
    }
}

# Every write goes through one of the helpers below, so -DryRun can print the
# action instead of doing it and the normal run keeps a single code path.

function New-InstallDirectory {
    param([string]$Path)
    if ($script:DryRunMode) {
        Write-Planned "create '$Path'"
        return
    }
    New-Item -ItemType Directory -Path $Path -Force | Out-Null
    if (-not (Test-Path -LiteralPath $Path -PathType Container)) {
        throw "the directory '$Path' could not be created"
    }
}

function Remove-InstallTree {
    param([string]$Path)
    if (-not (Test-Path -LiteralPath $Path)) {
        return
    }
    if ($script:DryRunMode) {
        Write-Planned "remove '$Path'"
        return
    }
    Remove-Item -LiteralPath $Path -Recurse -Force
}

function Get-InstallFileCount {
    param([string]$Path)
    return @(Get-ChildItem -LiteralPath $Path -Recurse -File -Force -ErrorAction SilentlyContinue).Count
}

function Copy-InstallItem {
    param(
        [string]$From,
        [string]$To,
        [string]$Label,
        [switch]$Recurse,
        [switch]$Quiet
    )
    if ($script:DryRunMode) {
        Write-Planned "copy $Label"
        return
    }
    if ($Recurse) {
        Copy-Item -LiteralPath $From -Destination $To -Recurse -Force
    } else {
        Copy-Item -LiteralPath $From -Destination $To -Force
    }
    if (-not $Quiet) {
        Write-Host "  copied $Label"
    }
}

function Copy-InstallTree {
    param([string]$From, [string]$To)
    if ($script:DryRunMode) {
        Write-Planned "copy '$From' to '$To'"
        return
    }
    Copy-Item -LiteralPath $From -Destination $To -Recurse -Force
    $expected = Get-InstallFileCount -Path $From
    $actual = Get-InstallFileCount -Path $To
    if ($actual -lt $expected) {
        throw "the copy at '$To' has $actual files but '$From' has $expected"
    }
}

function Move-InstallDirectory {
    param([string]$From, [string]$To)
    if ($script:DryRunMode) {
        Write-Planned "move '$From' to '$To'"
        return
    }
    if (Test-Path -LiteralPath $To) {
        throw "the destination '$To' already exists"
    }
    $fromRoot = [System.IO.Path]::GetPathRoot([System.IO.Path]::GetFullPath($From))
    $toRoot = [System.IO.Path]::GetPathRoot([System.IO.Path]::GetFullPath($To))
    if ($fromRoot -eq $toRoot) {
        Move-Item -LiteralPath $From -Destination $To
        return
    }
    # Across volumes a move is a copy and a delete; verify the copy, then delete.
    Copy-InstallTree -From $From -To $To
    try {
        Remove-Item -LiteralPath $From -Recurse -Force
    } catch {
        Write-Host "WARNING: the copy at '$From' could not be removed after moving it: $($_.Exception.Message)" -ForegroundColor Yellow
    }
}

function Remove-WorkingCopy {
    param(
        [string]$Path,
        [string]$Label,
        [switch]$Report
    )
    if (-not (Test-Path -LiteralPath $Path)) {
        return
    }
    if ($script:DryRunMode) {
        Write-Planned "remove the $Label at '$Path'"
        return
    }
    try {
        Remove-Item -LiteralPath $Path -Recurse -Force
        if ($Report) {
            Write-Host "  removed the $Label"
        }
    } catch {
        if ($Report) {
            Write-Host "WARNING: the plugin is installed, but the $Label at '$Path' could not be removed. Delete it by hand after checking that the plugin works." -ForegroundColor Yellow
        } else {
            Write-Host "WARNING: the $Label at '$Path' could not be removed: $($_.Exception.Message)" -ForegroundColor Yellow
        }
    }
}

function Assert-OutsidePlugins {
    param(
        [string]$Path,
        [string]$What,
        [string]$PluginsPath
    )
    $fullPath = [System.IO.Path]::GetFullPath($Path).TrimEnd([char[]]'\')
    $fullPlugins = [System.IO.Path]::GetFullPath($PluginsPath).TrimEnd([char[]]'\')
    if ($fullPath -eq $fullPlugins) {
        Fail "$What is '$Path', the Millennium plugin folder itself. A second plugin folder there makes Steam fail to start, so the installer refuses to use it."
    }
    if ($fullPath.StartsWith($fullPlugins + '\', [System.StringComparison]::OrdinalIgnoreCase)) {
        Fail "$What is '$Path', inside the Millennium plugin folder '$PluginsPath'. A second plugin folder there makes Steam fail to start, so the installer refuses to use it."
    }
}

function Assert-SinglePluginFolder {
    param(
        [string]$PluginsPath,
        [string]$PluginFolder,
        [string]$BackupPath
    )

    $folders = @()
    if (Test-Path -LiteralPath $PluginsPath -PathType Container) {
        $folders = @(Get-ChildItem -LiteralPath $PluginsPath -Directory -Filter ($PluginName + '*') -Force -ErrorAction SilentlyContinue)
    }
    if ($folders.Count -eq 0) {
        return
    }
    if (($folders.Count -eq 1) -and ($folders[0].Name -eq $PluginName)) {
        return
    }

    Write-Host ''
    if ($folders.Count -gt 1) {
        Write-Host "WARNING: Millennium's plugin folder already holds $($folders.Count) copies of Shortcut News:" -ForegroundColor Yellow
    } else {
        Write-Host "WARNING: Millennium's plugin folder holds a Shortcut News folder under the wrong name:" -ForegroundColor Yellow
    }
    foreach ($folder in $folders) {
        Write-Host "  $($folder.FullName)" -ForegroundColor Yellow
    }
    Write-Host ''
    Write-Host 'Millennium loads every folder in that directory as a plugin, and two copies of Shortcut News make Steam fail to start.'
    Write-Host "Keep exactly one folder named '$PluginName' and delete or rename the others, then run this script again."
    Write-Host "A leftover copy from an older installer (for example '$PluginName.old') can be deleted once you have checked that the folder you keep is the right one."
    Write-Host "The installer keeps its staging, swap and rollback folders outside '$PluginsPath' now ('$BackupPath' holds the rollback backup), so none of them belongs in the plugin folder."
    Fail 'The plugin folder is in an unsafe state, so nothing was changed. Fix the folders above and run this script again.'
}

function Restore-InterruptedRun {
    param(
        [string]$PluginFolder,
        [string]$RollbackFolder,
        [string]$SwapFolder
    )

    # A run can stop between the two renames (the live folder parked in
    # .scn-old) or after the promotion (a stale .scn-old left behind). Put the
    # live folder back, then drop the leftovers. Neither folder is in the scan
    # path, so this state never stops Steam from starting.
    $live = Test-Path -LiteralPath $PluginFolder
    $script:rollbackFolderCleared = $false

    if (Test-Path -LiteralPath $RollbackFolder) {
        if (-not $live) {
            if ($script:DryRunMode) {
                Write-Planned "restore the previous install left at '$RollbackFolder' to '$PluginFolder'"
                $script:rollbackFolderCleared = $true
            } else {
                try {
                    Move-Item -LiteralPath $RollbackFolder -Destination $PluginFolder
                    $script:rollbackFolderCleared = $true
                    Write-Host "  restored the previous install left at '$RollbackFolder'" -ForegroundColor Yellow
                } catch {
                    Fail "Could not restore the previous install from '$RollbackFolder': $($_.Exception.Message). Close Steam, then try again; if it keeps failing, run PowerShell as Administrator."
                }
            }
            $live = $true
        } else {
            if ($script:DryRunMode) {
                Write-Planned "remove the stale rollback copy at '$RollbackFolder'"
                $script:rollbackFolderCleared = $true
            } else {
                try {
                    Remove-Item -LiteralPath $RollbackFolder -Recurse -Force
                    $script:rollbackFolderCleared = $true
                    Write-Host "  removed the stale rollback copy at '$RollbackFolder'" -ForegroundColor Yellow
                } catch {
                    Write-Host "WARNING: the stale rollback copy at '$RollbackFolder' could not be removed: $($_.Exception.Message)" -ForegroundColor Yellow
                }
            }
        }
    }

    if (Test-Path -LiteralPath $SwapFolder) {
        if ($script:DryRunMode) {
            Write-Planned "remove the stale swap copy at '$SwapFolder'"
        } else {
            try {
                Remove-Item -LiteralPath $SwapFolder -Recurse -Force
                Write-Host "  removed the stale swap copy at '$SwapFolder'" -ForegroundColor Yellow
            } catch {
                Write-Host "WARNING: the stale swap copy at '$SwapFolder' could not be removed: $($_.Exception.Message)" -ForegroundColor Yellow
            }
        }
    }

    return $live
}

function Restore-PreviousInstall {
    param([string]$Reason)

    # Nothing in this function may run during a dry run: it is only reachable
    # from a failure path, and a dry run never fails a real install. If a future
    # path does reach it, print the intent instead of touching the live folder.
    if ($script:DryRunMode) {
        Write-Planned "restore the previous install ($Reason)"
        return
    }

    Remove-WorkingCopy -Path $stageDir -Label 'staged copy'
    Remove-WorkingCopy -Path $swapDir -Label 'swap copy'

    $problems = @()

    if ($script:newInstallPromoted -and (Test-Path -LiteralPath $pluginDir)) {
        try {
            Remove-Item -LiteralPath $pluginDir -Recurse -Force
        } catch {
            $problems += "the incomplete new install at '$pluginDir' could not be removed ($($_.Exception.Message))"
        }
    }

    # A backup that was still being copied must never be promoted by accident.
    if ((Test-Path -LiteralPath $backupDir) -and (-not $script:backupCopied)) {
        Remove-WorkingCopy -Path $backupDir -Label 'incomplete backup copy'
    }

    if (-not (Test-Path -LiteralPath $pluginDir)) {
        if (Test-Path -LiteralPath $oldDir) {
            try {
                Move-Item -LiteralPath $oldDir -Destination $pluginDir
            } catch {
                $problems += "the rollback copy at '$oldDir' could not be moved back ($($_.Exception.Message))"
            }
        } elseif (Test-Path -LiteralPath $backupDir) {
            try {
                Move-InstallDirectory -From $backupDir -To $pluginDir
            } catch {
                $problems += "the backup copy at '$backupDir' could not be moved back ($($_.Exception.Message))"
            }
        } elseif ($script:previousInstallMoved) {
            $problems += "the rollback copies at '$oldDir' and '$backupDir' are both missing"
        }
    } elseif ($script:previousInstallMoved) {
        $problems += "'$pluginDir' still exists, so the rollback copy could not be moved back"
    }

    # The live folder is back (or was never touched), so our copies are spare.
    if (($problems.Count -eq 0) -and (Test-Path -LiteralPath $pluginDir)) {
        Remove-WorkingCopy -Path $oldDir -Label 'rollback copy'
        Remove-WorkingCopy -Path $backupDir -Label 'backup copy'
    }

    if ($problems.Count -gt 0) {
        Fail "$Reason The previous install was not restored automatically: $($problems -join '; '). Do not delete '$oldDir' or '$backupDir'; copy one of them back to '$pluginDir' by hand, or run this script as Administrator."
    }
    Fail "$Reason The previous install, if any, is unchanged and the staged copy was removed."
}

function Remove-InstalledPlugin {
    param(
        [string]$PluginPath,
        [string]$DataRoot
    )

    Write-Step 'Removing the plugin folder'
    if (Test-Path -LiteralPath $PluginPath -PathType Container) {
        if ($script:DryRunMode) {
            Write-Planned "remove '$PluginPath'"
        } else {
            try {
                Remove-Item -LiteralPath $PluginPath -Recurse -Force
                Write-Host "  removed '$PluginPath'"
            } catch {
                Fail "Could not remove '$PluginPath': $($_.Exception.Message). Close Steam, then try again; if it keeps failing, run PowerShell as Administrator."
            }
        }
    } else {
        Write-Host "  '$PluginPath' does not exist, so there is nothing to remove"
    }

    if ($PurgeData) {
        if ($DataRoot -and (Test-Path -LiteralPath $DataRoot -PathType Container)) {
            if ($script:DryRunMode) {
                Write-Planned "remove '$DataRoot'"
            } else {
                try {
                    Remove-Item -LiteralPath $DataRoot -Recurse -Force
                    Write-Host "  removed '$DataRoot'"
                } catch {
                    Fail "The plugin folder was removed, but '$DataRoot' could not be removed: $($_.Exception.Message). Delete it by hand if you do not need it."
                }
            }
        } else {
            Write-Host '  -PurgeData was passed; there is no saved data to remove'
        }
    } elseif ($DataRoot -and (Test-Path -LiteralPath $DataRoot -PathType Container)) {
        Write-Host "  kept the saved data in '$DataRoot' (pass -PurgeData to delete it)"
    } else {
        Write-Host '  there is no saved data to keep'
    }

    Write-Host ''
    Write-Host 'Not touched by the uninstaller:' -ForegroundColor Yellow
    Write-Host '  per-game overlay files (<game>\steam_settings\load_dlls\*) and the dxgi.dll proxy in some game roots'
    Write-Host '  Remove those per game from the Shortcut News panel, or delete them by hand.'
    Write-Host '  Achievement stores, saves and steam_api64.dll are never touched.'
}

if ($Uninstall) {
    Write-Host 'Shortcut News uninstaller' -ForegroundColor White
} else {
    Write-Host 'Shortcut News installer' -ForegroundColor White
}
Write-Host "Source:  $SourceRoot"
Write-Host "Steam:   $SteamPath"
if ($script:DryRunMode) {
    Write-Host 'Mode:    dry run, nothing is changed'
}

if ((-not $Uninstall) -and (-not (Test-Path -LiteralPath (Join-Path $SourceRoot 'plugin.json') -PathType Leaf))) {
    Fail "plugin.json was not found next to this script. Run install.ps1 from the root of the steam-shortcut-news repository."
}

$SteamPath = $SteamPath.Trim().TrimEnd([char[]]'\/')
if (-not (Test-Path -LiteralPath $SteamPath -PathType Container)) {
    Fail "Steam was not found at '$SteamPath'. Check the folder or pass the right one, for example -SteamPath 'D:\Steam'. The folder is the one that contains steam.exe."
}
$SteamPath = (Resolve-Path -LiteralPath $SteamPath).ProviderPath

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
    if ($script:DryRunMode) {
        Write-Host ''
        Write-Host 'Steam is running. A dry run does not touch Steam, so it continues.' -ForegroundColor Yellow
    } elseif (-not $Force) {
        Write-Host ''
        Write-Host 'Steam is running.' -ForegroundColor Yellow
        Write-Host 'Quit Steam completely (right click the tray icon, choose Exit), then run this script again.'
        Write-Host 'Or pass -Force to continue while Steam is open.'
        exit 1
    } else {
        Write-Host ''
        if ($Uninstall) {
            Write-Host 'WARNING: Steam is running. Removing the plugin because -Force was passed.' -ForegroundColor Yellow
        } else {
            Write-Host 'WARNING: Steam is running. Installing because -Force was passed.' -ForegroundColor Yellow
        }
    }
}

$millenniumDir = Join-Path $SteamPath 'millennium'
$pluginsDir = Join-Path $millenniumDir 'plugins'
$pluginDir = Join-Path $pluginsDir $PluginName

$appDataRoot = $env:APPDATA
if ([string]::IsNullOrEmpty($appDataRoot)) {
    $appDataRoot = [Environment]::GetFolderPath('ApplicationData')
}
$dataRoot = $null
$backupRoot = $null
if (-not [string]::IsNullOrEmpty($appDataRoot)) {
    $dataRoot = Join-Path $appDataRoot 'shcut-news'
    $backupRoot = Join-Path $dataRoot 'backup'
} else {
    $backupRoot = Join-Path $millenniumDir '.scn-backup'
}

# The duplicate check must run for the uninstall path too: removing the
# canonical folder while a leftover copy stays behind is the 0.7.3 hazard.
Assert-SinglePluginFolder -PluginsPath $pluginsDir -PluginFolder $pluginDir -BackupPath $backupRoot

if ($Uninstall) {
    Remove-InstalledPlugin -PluginPath $pluginDir -DataRoot $dataRoot
    Write-Host ''
    if ($script:DryRunMode) {
        Write-Host 'Dry run finished. Nothing was changed.' -ForegroundColor Green
        Write-Host 'Run install.cmd -Uninstall without -DryRun, with Steam closed, to remove the plugin.'
    } else {
        Write-Host 'Shortcut News was removed.' -ForegroundColor Green
        if ((-not $PurgeData) -and $dataRoot -and (Test-Path -LiteralPath $dataRoot -PathType Container)) {
            Write-Host "  Your saved data is still in '$dataRoot'."
        }
        Write-Host ''
        Write-Host 'Restart Steam if it was running.'
    }
    exit 0
}

$swapDir = Join-Path $millenniumDir '.scn-swap'
$oldDir = Join-Path $millenniumDir '.scn-old'

$tempRoot = [System.IO.Path]::GetTempPath()
$stageDir = Join-Path $tempRoot ("shcut-news-install-" + $PID)

Assert-OutsidePlugins -Path $stageDir -What 'The staging folder' -PluginsPath $pluginsDir
Assert-OutsidePlugins -Path $swapDir -What 'The swap folder' -PluginsPath $pluginsDir
Assert-OutsidePlugins -Path $oldDir -What 'The rollback folder' -PluginsPath $pluginsDir
Assert-OutsidePlugins -Path $backupRoot -What 'The backup folder' -PluginsPath $pluginsDir

$pluginFolderExists = Restore-InterruptedRun -PluginFolder $pluginDir -RollbackFolder $oldDir -SwapFolder $swapDir

# The backup folder is named after the version it holds, so a restored or
# half-installed tree still gets a meaningful path.
$previousVersion = 'unknown'
$versionManifests = @(
    (Join-Path $pluginDir 'plugin.json'),
    (Join-Path $oldDir 'plugin.json')
)
foreach ($versionManifest in $versionManifests) {
    if (-not (Test-Path -LiteralPath $versionManifest -PathType Leaf)) {
        continue
    }
    try {
        $installedPlugin = Get-Content -LiteralPath $versionManifest -Raw -ErrorAction Stop | ConvertFrom-Json
        $installedVersion = [string]$installedPlugin.version
        if (-not [string]::IsNullOrWhiteSpace($installedVersion)) {
            $previousVersion = $installedVersion
        }
    } catch {
        $previousVersion = 'unknown'
    }
    break
}
$previousVersion = $previousVersion -replace '[^A-Za-z0-9._-]', '_'
$backupDir = Join-Path $backupRoot $previousVersion

if ($script:DryRunMode) {
    Write-Host ''
    Write-Host 'Paths this run would use:'
    Write-Host "  plugin folder:  $pluginDir"
    Write-Host "  staging:        $stageDir"
    Write-Host "  swap copy:      $swapDir"
    Write-Host "  rollback copy:  $oldDir"
    Write-Host "  backup:         $backupDir"
    if (-not $pluginFolderExists) {
        Write-Host '  there is no installed plugin to back up'
    }
}

if (-not (Test-Path -LiteralPath $millenniumDir -PathType Container)) {
    Write-Host ''
    Write-Host "WARNING: Millennium does not look installed in this Steam folder ('millennium' is missing)." -ForegroundColor Yellow
    Write-Host 'The plugin files are copied anyway, but Steam will not load them until Millennium is installed.'
}

$pnpmCommand = Get-Command pnpm -ErrorAction SilentlyContinue
if (-not $pnpmCommand) {
    Fail "pnpm was not found. Install Node.js 24 or newer, then run 'npm install -g pnpm'. If you use Corepack, run 'corepack enable pnpm' instead. The plugin was not installed."
}

$pnpm = $pnpmCommand.Source
if ([string]::IsNullOrEmpty($pnpm)) {
    $pnpm = 'pnpm'
}

if ($script:DryRunMode) {
    Write-Step 'Building the plugin (pnpm install --frozen-lockfile, pnpm run build)'
    Write-Planned "run 'pnpm install --frozen-lockfile'"
    Write-Planned "run 'pnpm run build'"
} else {
    Invoke-Pnpm -Arguments @('install', '--frozen-lockfile') -What 'Installing dependencies (pnpm install --frozen-lockfile)' -Hint "If pnpm reports the lockfile is out of date, run 'pnpm install' in the repository and commit pnpm-lock.yaml."
    Invoke-Pnpm -Arguments @('run', 'build') -What 'Building the plugin (pnpm run build)'
}

Write-Step 'Checking the build output'
$builtEntry = Join-Path $SourceRoot '.millennium\Dist\index.js'
if ($script:DryRunMode) {
    Write-Planned "check '$builtEntry'"
    if (-not (Test-Path -LiteralPath $builtEntry -PathType Leaf)) {
        Write-Host '  the bundle does not exist yet; a real run builds it before this check' -ForegroundColor DarkGray
    }
} elseif (-not (Test-Path -LiteralPath $builtEntry -PathType Leaf)) {
    Fail "The build finished but '.millennium\Dist\index.js' is missing. Check the build output above."
}

Write-Step "Staging the new install in $stageDir"
try {
    if (Test-Path -LiteralPath $stageDir) {
        Remove-InstallTree -Path $stageDir
    }
    New-InstallDirectory -Path $stageDir
} catch [System.UnauthorizedAccessException] {
    Remove-WorkingCopy -Path $stageDir -Label 'staged copy'
    Fail "Access denied while writing to '$stageDir'. Run PowerShell as Administrator and try again. The previous install was left untouched."
} catch {
    Remove-WorkingCopy -Path $stageDir -Label 'staged copy'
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
        Copy-InstallItem -From $source -To $stageDir -Label $item -Recurse
    } catch [System.UnauthorizedAccessException] {
        Remove-WorkingCopy -Path $stageDir -Label 'staged copy'
        Fail "Access denied while copying '$item' to '$stageDir'. Run PowerShell as Administrator and try again. The previous install was left untouched."
    } catch {
        Remove-WorkingCopy -Path $stageDir -Label 'staged copy'
        Fail "Could not copy '$item': $($_.Exception.Message). Close Steam, then try again; if it keeps failing, run PowerShell as Administrator. The previous install was left untouched."
    }
}

# The overlay folder ships the built DLLs and the bundled sound presets; the Rust
# source and cargo target directory must not be copied into the Steam plugin.
# The overlay does not need the presets: a missing sound only means silence, so
# the DLLs are copied even when overlay\sounds has no .wav file.
$overlaySource = Join-Path $SourceRoot 'overlay'
$overlayDll = Join-Path $overlaySource 'shortcut_news_overlay.dll'
$overlayLoader = Join-Path $overlaySource 'dxgi.dll'
$overlayPrefetch = Join-Path $overlaySource 'icons_prefetch.exe'
$overlaySounds = Join-Path $overlaySource 'sounds'
$soundPresets = @(Get-ChildItem -LiteralPath $overlaySounds -Filter '*.wav' -File -ErrorAction SilentlyContinue)
if (Test-Path -LiteralPath $overlayDll -PathType Leaf) {
    $overlayStage = Join-Path $stageDir 'overlay'
    New-InstallDirectory -Path $overlayStage
    Copy-InstallItem -From $overlayDll -To $overlayStage -Label 'overlay\shortcut_news_overlay.dll' -Quiet
    if ($soundPresets.Count -gt 0) {
        $soundStage = Join-Path $overlayStage 'sounds'
        New-InstallDirectory -Path $soundStage
        foreach ($preset in $soundPresets) {
            Copy-InstallItem -From $preset.FullName -To $soundStage -Label ("overlay\sounds\" + $preset.Name) -Quiet
        }
    }
    if (Test-Path -LiteralPath $overlayLoader -PathType Leaf) {
        Copy-InstallItem -From $overlayLoader -To $overlayStage -Label 'overlay\dxgi.dll' -Quiet
        if (Test-Path -LiteralPath $overlayPrefetch -PathType Leaf) {
            Copy-InstallItem -From $overlayPrefetch -To $overlayStage -Label 'overlay\icons_prefetch.exe' -Quiet
        }
        if (-not $script:DryRunMode) {
            if ($soundPresets.Count -gt 0) {
                Write-Host "  copied overlay (overlay DLL, dxgi loader and $($soundPresets.Count) sounds)"
            } else {
                Write-Host '  copied overlay (overlay DLL and dxgi loader) without sound presets; the toast will be silent' -ForegroundColor Yellow
            }
        }
    } else {
        Write-Host '  WARNING: overlay\dxgi.dll is missing, so RUNE/CODEX games will not get the in-game overlay.' -ForegroundColor Yellow
        Write-Host '           Build it with: cargo build --workspace --manifest-path overlay/Cargo.toml --release'
        Write-Host '           then copy overlay\target\release\dxgi.dll into overlay\.'
    }
} else {
    Write-Host "  skip overlay: '$overlayDll' is missing, so the in-game overlay is not installed." -ForegroundColor DarkGray
    Write-Host '  Build it with: cargo build --workspace --manifest-path overlay/Cargo.toml --release' -ForegroundColor DarkGray
    Write-Host '  then copy overlay\target\release\shortcut_news_overlay.dll and dxgi.dll into overlay\.' -ForegroundColor DarkGray
}

Write-Step 'Checking the staged files'
$stagedManifest = Join-Path $stageDir 'plugin.json'
$stagedEntry = Join-Path $stageDir '.millennium\Dist\index.js'
if ($script:DryRunMode) {
    Write-Planned "check '$stagedManifest'"
    Write-Planned "check '$stagedEntry'"
} else {
    if (-not (Test-Path -LiteralPath $stagedManifest -PathType Leaf)) {
        Remove-WorkingCopy -Path $stageDir -Label 'staged copy'
        Fail "plugin.json is missing from '$stageDir', so the plugin would not load. The previous install was left untouched."
    }
    if (-not (Test-Path -LiteralPath $stagedEntry -PathType Leaf)) {
        Remove-WorkingCopy -Path $stageDir -Label 'staged copy'
        Fail "'$stagedEntry' is missing from the staged copy, so the plugin would not load. Check that .millennium\Dist was built and copied. The previous install was left untouched."
    }
}

Write-Step "Preparing the swap copy in $swapDir"
try {
    if (Test-Path -LiteralPath $swapDir) {
        Remove-InstallTree -Path $swapDir
    }
    New-InstallDirectory -Path $swapDir
    if ($script:DryRunMode) {
        Write-Planned "copy the staged files to '$swapDir'"
    } else {
        Get-ChildItem -LiteralPath $stageDir -Force | Copy-Item -Destination $swapDir -Recurse -Force
    }
} catch [System.UnauthorizedAccessException] {
    Remove-WorkingCopy -Path $swapDir -Label 'swap copy'
    Remove-WorkingCopy -Path $stageDir -Label 'staged copy'
    Fail "Access denied while writing to '$swapDir'. Run PowerShell as Administrator and try again. The previous install was left untouched."
} catch {
    Remove-WorkingCopy -Path $swapDir -Label 'swap copy'
    Remove-WorkingCopy -Path $stageDir -Label 'staged copy'
    Fail "Could not prepare '$swapDir': $($_.Exception.Message). Close Steam, then try again; if it keeps failing, run PowerShell as Administrator. The previous install was left untouched."
}

if (-not $script:DryRunMode) {
    $swapManifest = Join-Path $swapDir 'plugin.json'
    $swapEntry = Join-Path $swapDir '.millennium\Dist\index.js'
    if ((-not (Test-Path -LiteralPath $swapManifest -PathType Leaf)) -or (-not (Test-Path -LiteralPath $swapEntry -PathType Leaf))) {
        Remove-WorkingCopy -Path $swapDir -Label 'swap copy'
        Remove-WorkingCopy -Path $stageDir -Label 'staged copy'
        Fail "The copy at '$swapDir' is incomplete, so it was not swapped in. The previous install was left untouched."
    }
}

Write-Step 'Swapping in the new install'
$script:backupCopied = $false
$script:previousInstallMoved = $false
$script:newInstallPromoted = $false

try {
    if ($pluginFolderExists) {
        if (Test-Path -LiteralPath $backupDir) {
            Remove-InstallTree -Path $backupDir
        }
        New-InstallDirectory -Path $backupRoot
        Copy-InstallTree -From $pluginDir -To $backupDir
        $script:backupCopied = $true
        if ($script:DryRunMode) {
            Write-Planned "keep the previous install as '$backupDir'"
        } else {
            Write-Host "  kept the previous install as '$backupDir'"
        }

        if ((Test-Path -LiteralPath $oldDir) -and (-not $script:rollbackFolderCleared)) {
            Remove-InstallTree -Path $oldDir
        }
        Move-InstallDirectory -From $pluginDir -To $oldDir
        $script:previousInstallMoved = $true
    } else {
        Write-Host '  no previous install to keep'
    }

    # Millennium normally creates the plugin folder on its first start; create
    # it here too so a Steam folder that never ran Millennium still works.
    if (-not (Test-Path -LiteralPath $pluginsDir -PathType Container)) {
        New-InstallDirectory -Path $pluginsDir
    }
    Move-InstallDirectory -From $swapDir -To $pluginDir
    $script:newInstallPromoted = $true
} catch [System.UnauthorizedAccessException] {
    Restore-PreviousInstall "Access denied while replacing '$pluginDir'. Run PowerShell as Administrator and try again."
} catch {
    Restore-PreviousInstall "Could not replace '$pluginDir': $($_.Exception.Message). Close Steam, then try again; if it keeps failing, run PowerShell as Administrator."
}

Write-Step 'Checking the installed files'
$installedManifest = Join-Path $pluginDir 'plugin.json'
$installedEntry = Join-Path $pluginDir '.millennium\Dist\index.js'
if ($script:DryRunMode) {
    Write-Planned "check '$installedManifest'"
    Write-Planned "check '$installedEntry'"
} else {
    if (-not (Test-Path -LiteralPath $installedManifest -PathType Leaf)) {
        Restore-PreviousInstall "The swap finished but plugin.json is missing from '$pluginDir'."
    }
    if (-not (Test-Path -LiteralPath $installedEntry -PathType Leaf)) {
        Restore-PreviousInstall "The swap finished but '$installedEntry' is missing, so the plugin would not load."
    }
}

# The rollback and backup copies are only deleted once the new install has been
# verified. The staged copy in %TEMP% is deleted either way.
Remove-WorkingCopy -Path $oldDir -Label 'rollback copy' -Report
Remove-WorkingCopy -Path $backupDir -Label 'backup copy' -Report
Remove-WorkingCopy -Path $stageDir -Label 'staged copy' -Report

Write-Host ''
if ($script:DryRunMode) {
    Write-Host 'Dry run finished. Nothing was changed.' -ForegroundColor Green
    Write-Host 'Run install.cmd without -DryRun, with Steam closed, to install.'
} else {
    Write-Host 'Shortcut News is installed.' -ForegroundColor Green
    Write-Host "  $pluginDir"
    Write-Host ''
    Write-Host 'Next step: restart Steam (quit it completely, then start it again).'
    Write-Host 'Then open the Shortcut News panel under Millennium.'
    Write-Host 'News work without a key. Achievements need a free Steam Web API key from https://steamcommunity.com/dev/apikey.'
}

exit 0
