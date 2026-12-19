# Adds "NIDS" to the desktop and Start menu. Used by both installers.
$shell = New-Object -ComObject WScript.Shell
foreach ($folder in 'Desktop', 'Programs') {
    $shortcut = $shell.CreateShortcut((Join-Path ([Environment]::GetFolderPath($folder)) 'NIDS.lnk'))
    $shortcut.TargetPath = Join-Path $PSScriptRoot 'start-live.cmd'
    $shortcut.WorkingDirectory = $PSScriptRoot
    $shortcut.IconLocation = "$env:WINDIR\System32\imageres.dll,73"
    $shortcut.WindowStyle = 7  # minimized
    $shortcut.Description = 'Start NIDS and open it in the browser'
    $shortcut.Save()
}
