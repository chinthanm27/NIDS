# Stops this installation's API, collector and web app. Other programs are left alone.
$mine = [regex]::Escape($PSScriptRoot) + '\\(backend|frontend|python|node)\\.*(uvicorn app\.main:app|-m collector|next"? start|frontend\\server\.js)'
$all = Get-CimInstance Win32_Process
function Stop-Tree($id) {
    foreach ($child in $all | Where-Object { $_.ParentProcessId -eq $id }) { Stop-Tree $child.ProcessId }
    Stop-Process -Id $id -Force -Confirm:$false -ErrorAction SilentlyContinue
}
$found = @($all | Where-Object { $_.Name -match '^(python|node|cmd)' -and $_.CommandLine -match $mine })
foreach ($p in $found) { Stop-Tree $p.ProcessId }
if ($found.Count) { Write-Host 'NIDS stopped.' } else { Write-Host 'NIDS was not running.' }
exit 0
