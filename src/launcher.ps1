param(
    [ValidateSet('Start', 'Stop', 'Status')]
    [string]$Mode = 'Start',
    [switch]$Quiet
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$ApiPort = if ($env:NCMWE_PORT) { [int]$env:NCMWE_PORT } else { 17654 }
$CdpPort = if ($env:NCMWE_CDP_PORT) { [int]$env:NCMWE_CDP_PORT } else { 9222 }
$Api = "http://127.0.0.1:$ApiPort"
$Cdp = "http://127.0.0.1:$CdpPort"
$Title = '云幕 CloudVeil'

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class CloudVeilWindow {
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
}
'@ -ErrorAction SilentlyContinue

function Show-NetEaseWindow {
    # A previous instance may have been closed while minimized; make sure the
    # plugin-enabled launch is actually visible to the user.
    # CDP can become ready a few seconds before the first top-level window
    # appears on a cold start, so allow up to 15 seconds here.
    for ($i = 0; $i -lt 60; $i++) {
        $main = Get-Process -Name 'cloudmusic' -ErrorAction SilentlyContinue |
            Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
        if ($main) {
            if ([CloudVeilWindow]::IsIconic($main.MainWindowHandle)) {
                [void][CloudVeilWindow]::ShowWindowAsync($main.MainWindowHandle, 9)
            }
            return
        }
        Start-Sleep -Milliseconds 250
    }
}

function Write-Info([string]$Message, [string]$Color = 'Gray') {
    if (-not $Quiet) { Write-Host $Message -ForegroundColor $Color }
}

function Show-Failure([string]$Message) {
    if ($Quiet) {
        Add-Type -AssemblyName System.Windows.Forms -ErrorAction SilentlyContinue
        [System.Windows.Forms.MessageBox]::Show($Message, $Title, 'OK', 'Warning') | Out-Null
    } else {
        Write-Host $Message -ForegroundColor Red
    }
}

function Test-CloudVeil {
    try {
        $r = Invoke-RestMethod -Uri "$Api/api/health" -TimeoutSec 1 -ErrorAction Stop
        return ($r.ok -eq $true -and $r.name -eq 'cloudveil')
    } catch { return $false }
}

function Test-Cdp {
    try {
        $r = Invoke-WebRequest -Uri "$Cdp/json/version" -UseBasicParsing -TimeoutSec 2 -ErrorAction Stop
        return ($r.StatusCode -eq 200)
    } catch { return $false }
}

function Get-NetEaseExe {
    $proc = Get-Process -Name 'cloudmusic' -ErrorAction SilentlyContinue |
        Where-Object { $_.Path -and $_.Path -match 'cloudmusic\.exe$' } |
        Select-Object -First 1
    if ($proc) { return $proc.Path }
    try {
        $pkg = Get-AppxPackage -Name '1F8B0F94.122165AE053F' -ErrorAction Stop | Select-Object -First 1
        if ($pkg) {
            $candidate = Join-Path $pkg.InstallLocation 'VFS\ProgramFilesX86\NetEase\CloudMusic\cloudmusic.exe'
            if (Test-Path -LiteralPath $candidate) { return $candidate }
        }
    } catch { }
    try {
        $pkgDir = Get-ChildItem -LiteralPath 'C:\Program Files\WindowsApps' -Directory -ErrorAction Stop |
            Where-Object { $_.Name -match '^1F8B0F94\.122165AE053F_.*_x64__j2p0p5q0044a6$' } |
            Sort-Object Name -Descending | Select-Object -First 1
        if ($pkgDir) {
            $candidate = Join-Path $pkgDir.FullName 'VFS\ProgramFilesX86\NetEase\CloudMusic\cloudmusic.exe'
            if (Test-Path -LiteralPath $candidate) { return $candidate }
        }
    } catch { }
    return $null
}

function Find-Runtime([string]$EnvName, [string]$Relative, [string]$CommandName) {
    $fromEnv = [Environment]::GetEnvironmentVariable($EnvName)
    if ($fromEnv -and (Test-Path -LiteralPath $fromEnv)) { return $fromEnv }
    $bundled = Join-Path $env:USERPROFILE ".dsh\dsh-runtimes\dsh-primary-runtime\dependencies\$Relative"
    if (Test-Path -LiteralPath $bundled) { return $bundled }
    $cmd = Get-Command $CommandName -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($cmd) { return $cmd.Source }
    return $null
}

function Stop-CloudVeil {
    if (Test-CloudVeil) {
        try {
            Invoke-RestMethod -Uri "$Api/api/shutdown" -Method Post -ContentType 'application/json' -Body '{}' -TimeoutSec 3 | Out-Null
        } catch { }
        for ($i = 0; $i -lt 25; $i++) {
            Start-Sleep -Milliseconds 200
            if (-not (Test-CloudVeil)) { break }
        }
    }
    # Best-effort cleanup if a previous daemon was killed hard.
    Get-CimInstance Win32_Process -Filter "Name='python.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -match 'cloudveil.*capture_worker\.py|capture_worker\.py.*NCMWE_CloudVeil_Capture' } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -match 'cloudveil.*daemon\.mjs|cloudveil[/\\]src[/\\]daemon\.mjs' } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    try {
        $weExe = 'D:\Steam\steamapps\common\wallpaper_engine\wallpaper64.exe'
        if (-not (Test-Path -LiteralPath $weExe)) {
            $engineCfg = Get-Content -LiteralPath (Join-Path $env:LOCALAPPDATA 'NCMWallpaperEngine\we-path.txt') -ErrorAction SilentlyContinue
            if ($engineCfg) { $weExe = $engineCfg.Trim() }
        }
        if (Test-Path -LiteralPath $weExe) {
            Start-Process -FilePath $weExe -ArgumentList @('-control', 'closeWallpaper', '-location', 'NCMWE_CloudVeil_Capture') -WindowStyle Hidden -ErrorAction SilentlyContinue
        }
    } catch { }
}

try {
    if ($Mode -eq 'Stop') {
        Stop-CloudVeil
        Write-Info '云幕已停止，网易云音乐已恢复原始界面。' 'Green'
        exit 0
    }

    if ($Mode -eq 'Status') {
        if (Test-CloudVeil) {
            $state = Invoke-RestMethod -Uri "$Api/api/state" -TimeoutSec 2
            Write-Host '云幕正在运行' -ForegroundColor Green
            Write-Host ("  状态: {0} {1}" -f $state.status.phase, $state.status.message)
            Write-Host ("  帧率: {0} FPS  画布: {1} × {2}" -f $state.status.fps, $state.status.width, $state.status.height)
            $selected = $state.wallpapers | Where-Object { $_.id -eq $state.selectedId } | Select-Object -First 1
            if ($selected) { Write-Host ("  壁纸: {0}" -f $selected.title) }
        } else { Write-Host '云幕当前未运行。' -ForegroundColor Yellow }
        if (Test-Cdp) { Write-Host '网易云音乐调试端口: 已开启' } else { Write-Host '网易云音乐调试端口: 未开启' }
        exit 0
    }

    $Node = Find-Runtime 'NCMWE_NODE' 'node\bin\node.exe' 'node.exe'
    $Python = Find-Runtime 'NCMWE_PYTHON' 'python\python.exe' 'python.exe'
    if (-not $Node) { throw '找不到 Node.js 运行时。请确认已安装 DeepSeek Harness 运行时，或在 NCMWE_NODE 中指定 node.exe。' }
    if (-not $Python) { throw '找不到 Python 运行时。请确认已安装 DeepSeek Harness 运行时，或在 NCMWE_PYTHON 中指定 python.exe。' }
    $env:NCMWE_NODE = $Node
    $env:NCMWE_PYTHON = $Python

    $daemonRunning = Test-CloudVeil
    $cdpReady = Test-Cdp
    if ($daemonRunning -and $cdpReady) {
        Show-NetEaseWindow
        Write-Info '云幕已经在运行。点击网易云音乐右下角的「动态壁纸」即可使用。' 'Green'
        exit 0
    }

    if (-not $cdpReady) {
        $exe = Get-NetEaseExe
        if (-not $exe) { throw '找不到已安装的网易云音乐（Microsoft Store 版）。请先安装并登录网易云音乐后再运行云幕。' }
        $existing = Get-Process -Name 'cloudmusic' -ErrorAction SilentlyContinue
        if ($existing) {
            Write-Info '需要重启网易云音乐以接入动态壁纸（正在播放的音乐会暂停，稍后可从原歌单继续）。' 'Yellow'
            $existing | Stop-Process -Force -ErrorAction SilentlyContinue
            Get-Process -Name 'cloudmusic_reporter' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
            Start-Sleep -Milliseconds 900
        }
        Write-Info '正在以插件兼容模式启动网易云音乐…'
        Start-Process -FilePath $exe -WorkingDirectory (Split-Path -Parent $exe) -ArgumentList "--remote-debugging-port=$CdpPort"
        $ready = $false
        for ($i = 0; $i -lt 50; $i++) {
            Start-Sleep -Milliseconds 400
            if (Test-Cdp) { $ready = $true; break }
        }
        if (-not $ready) { throw '网易云音乐未能成功启动。请手动打开网易云音乐后再双击云幕启动脚本。' }
        Show-NetEaseWindow
    }

    if (-not $daemonRunning) {
        $daemon = Join-Path $PSScriptRoot 'daemon.mjs'
        $logDir = Join-Path $Root 'logs'
        New-Item -ItemType Directory -Force -Path $logDir | Out-Null
        Start-Process -FilePath $Node -ArgumentList @("`"$daemon`"") -WorkingDirectory $Root -WindowStyle Hidden | Out-Null
        $started = $false
        for ($i = 0; $i -lt 45; $i++) {
            Start-Sleep -Milliseconds 300
            if (Test-CloudVeil) { $started = $true; break }
        }
        if (-not $started) {
            throw "云幕后台未能在预期时间内启动。请查看日志：$logDir\daemon.log"
        }
        # Wait for the first rendered frame so the success message is meaningful.
        for ($i = 0; $i -lt 20; $i++) {
            try {
                $state = Invoke-RestMethod -Uri "$Api/api/state" -TimeoutSec 1
                if ($state.status.phase -eq 'running') { break }
            } catch { }
            Start-Sleep -Milliseconds 250
        }
    }

    Show-NetEaseWindow
    Write-Info '云幕已启动！' 'Green'
    Write-Info '  打开网易云音乐，点击右下角的「动态壁纸」，选择任意已安装的 Wallpaper Engine 壁纸即可。'
    Write-Info '  支持视频、场景、网页类壁纸；关闭面板即回到正常听歌界面。'
    exit 0
} catch {
    Show-Failure ("云幕启动失败：`r`n" + $_.Exception.Message)
    exit 1
}
