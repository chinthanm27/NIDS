# Installs or updates NIDS for the current Windows user. No administrator rights are needed for this part.
# Accounts, settings and history from an earlier version are kept.
$ErrorActionPreference = 'Stop'
$from = Join-Path $PSScriptRoot 'app'
$to = if ($env:NS_INSTALL_DIR) { $env:NS_INSTALL_DIR } else { Join-Path $env:LOCALAPPDATA 'Programs\NIDS' }
function Stop-Install($message) { Write-Host "`n$message" -ForegroundColor Red; exit 1 }

if (-not [Environment]::Is64BitOperatingSystem -or [Environment]::OSVersion.Version.Major -lt 10) {
    Stop-Install 'NIDS needs 64-bit Windows 10 or 11.'
}
Write-Host "Installing NIDS (Network Intrusion Detection System) to $to ..." -ForegroundColor Cyan
if (Test-Path (Join-Path $to 'stop-live.ps1')) { & (Join-Path $to 'stop-live.ps1') | Out-Null }
New-Item -ItemType Directory -Force -Path (Join-Path $to 'backend') | Out-Null
# mirror only the program folders, so backend\.env and the database are never touched
foreach ($dir in 'python', 'node', 'frontend', 'backend\app', 'backend\collector') {
    robocopy (Join-Path $from $dir) (Join-Path $to $dir) /MIR /MT:8 /R:2 /W:1 /NFL /NDL /NJH /NJS /NP | Out-Null
    if ($LASTEXITCODE -ge 8) { Stop-Install "Could not copy $dir. Close NIDS and check that the disk has 1 GB free, then try again." }
}
Get-ChildItem $from -File | Copy-Item -Destination $to -Force
Get-ChildItem $to -Recurse -File -Include *.ps1, *.cmd, *.exe, *.dll, *.pyd | Unblock-File

Push-Location (Join-Path $to 'backend')
try { & (Join-Path $to 'python\python.exe') -m app.first_run; if ($LASTEXITCODE) { Stop-Install 'Could not create the settings file.' } }
finally { Pop-Location }
if (-not $env:NS_NO_SHORTCUT) { & (Join-Path $to 'create-shortcut.ps1') }

# Npcap is the driver that lets NIDS read this PC's traffic. Its licence asks users to get it from its own site.
$driver = "$env:WINDIR\System32\Npcap\wpcap.dll"
if (-not (Test-Path $driver)) {
    Write-Host "`nOne more step: install Npcap, the free driver that reads this computer's network traffic." -ForegroundColor Yellow
    Write-Host '  1. On the page that opens, download and run the "Npcap installer for Windows".'
    Write-Host '  2. Keep the default options and finish its installer.'
    Write-Host 'This window continues by itself when Npcap is ready. (Close it to do this later.)'
    Start-Process 'https://npcap.com/#download'
    while (-not (Test-Path $driver)) { Start-Sleep -Seconds 2 }
    Start-Sleep -Seconds 5  # let its installer start the driver
}
$npcap = Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Services\npcap\Parameters' -ErrorAction SilentlyContinue
if ($npcap.AdminOnly -eq 1) {
    Write-Host "`nNpcap is limited to administrators, so Run would fail. Run its installer again and untick" -ForegroundColor Yellow
    Write-Host '"Restrict Npcap driver''s access to Administrators only".' -ForegroundColor Yellow
}
Write-Host "`nInstalled. Opening NIDS: create your account, then press Run." -ForegroundColor Green
& (Join-Path $to 'start-live.ps1')
exit $LASTEXITCODE
