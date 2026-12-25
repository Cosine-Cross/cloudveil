param(
    [switch]$Autostart,
    [switch]$Desktop
)

$ErrorActionPreference = 'Stop'
$Root = $PSScriptRoot
$Launcher = Join-Path $Root 'src\launcher.ps1'
$Icon = Join-Path $Root 'assets\cloudveil.ico'
$Shell = New-Object -ComObject WScript.Shell

function New-CloudVeilShortcut([string]$Path) {
    $shortcut = $Shell.CreateShortcut($Path)
    $shortcut.TargetPath = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $shortcut.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$Launcher`" -Mode Start -Quiet"
    $shortcut.WorkingDirectory = $Root
    $shortcut.Description = '云幕 CloudVeil — 在网易云音乐中使用 Wallpaper Engine 动态壁纸'
    if (Test-Path -LiteralPath $Icon) { $shortcut.IconLocation = "$Icon,0" }
    $shortcut.Save()
}

$startMenu = [Environment]::GetFolderPath('Programs')
$startLink = Join-Path $startMenu '云幕 · 网易云音乐动态壁纸.lnk'
New-CloudVeilShortcut $startLink
Write-Host "已创建开始菜单快捷方式：$startLink" -ForegroundColor Green

if ($Desktop) {
    $desktopLink = Join-Path ([Environment]::GetFolderPath('Desktop')) '云幕 · 动态壁纸.lnk'
    New-CloudVeilShortcut $desktopLink
    Write-Host "已创建桌面快捷方式：$desktopLink" -ForegroundColor Green
}

if ($Autostart) {
    $startup = [Environment]::GetFolderPath('Startup')
    $autoLink = Join-Path $startup '云幕 · 网易云音乐动态壁纸.lnk'
    New-CloudVeilShortcut $autoLink
    Write-Host "已设置登录后自动启动：$autoLink" -ForegroundColor Green
}

Write-Host ''
Write-Host '以后请从开始菜单打开「云幕 · 网易云音乐动态壁纸」。' -ForegroundColor Cyan
Write-Host '需要恢复原始网易云音乐界面时，运行项目目录中的 stop.cmd 即可。'
