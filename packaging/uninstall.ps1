param([Parameter(Mandatory)][string]$Path)
$Path = [IO.Path]::GetFullPath($Path).TrimEnd('\')
# only ever delete a folder that this package created
foreach ($f in 'python\python.exe', 'node\node.exe', 'backend\app\first_run.py', 'uninstall.ps1') {
    if (-not (Test-Path (Join-Path $Path $f))) { Write-Host "This is not an installed copy of NIDS: $Path"; exit 1 }
}
if (-not $env:NS_CONFIRM_UNINSTALL) {
    $answer = Read-Host "Remove NIDS, including its settings and network history on this PC? Type YES to continue"
    if ($answer -ne 'YES') { Write-Host 'Nothing was removed.'; exit 0 }
}
& (Join-Path $Path 'stop-live.ps1')
Start-Sleep -Seconds 1
$shell = New-Object -ComObject WScript.Shell
foreach ($folder in 'Desktop', 'Programs') {
    $link = Join-Path ([Environment]::GetFolderPath($folder)) 'NIDS.lnk'
    if ((Test-Path $link) -and $shell.CreateShortcut($link).TargetPath -eq (Join-Path $Path 'start-live.cmd')) { Remove-Item $link -Force }
}
Remove-Item $Path -Recurse -Force
if (Test-Path $Path) { Write-Host "Some files could not be removed from $Path"; exit 1 }
Write-Host 'NIDS was removed. Npcap stays installed; remove it in Windows Settings > Apps if nothing else uses it.'
