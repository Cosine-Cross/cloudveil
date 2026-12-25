$ErrorActionPreference = 'SilentlyContinue'
$Root = $PSScriptRoot
& (Join-Path $Root 'src\launcher.ps1') -Mode Stop

$linkNames = @(
    (Join-Path ([Environment]::GetFolderPath('Programs')) '云幕 · 网易云音乐动态壁纸.lnk'),
    (Join-Path ([Environment]::GetFolderPath('Startup')) '云幕 · 网易云音乐动态壁纸.lnk'),
    (Join-Path ([Environment]::GetFolderPath('Desktop')) '云幕 · 动态壁纸.lnk')
)
foreach ($link in $linkNames) {
    if (Test-Path -LiteralPath $link) {
        Remove-Item -LiteralPath $link -Force
        Write-Host "已移除快捷方式：$link" -ForegroundColor Yellow
    }
}
Write-Host '云幕插件已停止并移除快捷方式。项目文件和你的壁纸库未被删除。' -ForegroundColor Green
