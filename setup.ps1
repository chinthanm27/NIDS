# One-time setup for NIDS on Windows. Run it through setup.cmd.
# Safe to re-run: it keeps an existing backend\.env and the accounts database.
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$backend = Join-Path $root 'backend'
$frontend = Join-Path $root 'frontend'

function Stop-Setup($message) { Write-Host "`n$message" -ForegroundColor Red; exit 1 }
function Invoke-Step($title, [scriptblock]$body) {
    Write-Host "`n== $title" -ForegroundColor Cyan
    & $body
    if ($LASTEXITCODE) { Stop-Setup "$title failed (see the messages above)." }
}

# --- requirements -----------------------------------------------------------
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { Stop-Setup 'Node.js 20 or newer is required. Install it with:  winget install OpenJS.NodeJS.LTS   then run setup again.' }
if ([int]((node -v) -replace '^v(\d+)\..*', '$1') -lt 20) { Stop-Setup "Node.js 20 or newer is required (found $(node -v))." }

$python = Join-Path $backend '.venv\Scripts\python.exe'
if (-not (Test-Path $python)) {
    $found = $null
    $candidates = @(@('py', '-3.13'), @('py', '-3.12'), @('py', '-3.11'), @('py', '-3.10'), @('python'))
    foreach ($c in $candidates) {
        if (-not (Get-Command $c[0] -ErrorAction SilentlyContinue)) { continue }
        $extra = @($c | Select-Object -Skip 1)
        $ErrorActionPreference = 'Continue'
        $v = & $c[0] @extra -c 'import sys; print(sys.version_info[0]*100+sys.version_info[1])' 2>$null
        $ErrorActionPreference = 'Stop'
        if ($LASTEXITCODE -eq 0 -and [int]$v -ge 310 -and [int]$v -le 313) { $found = $c; break }
    }
    if (-not $found) { Stop-Setup 'Python 3.10 to 3.13 is required. Install it with:  winget install Python.Python.3.13   then run setup again.' }
    $extra = @($found | Select-Object -Skip 1)
    Invoke-Step "Creating Python environment ($($found -join ' '))" { & $found[0] @extra -m venv (Join-Path $backend '.venv') }
}

# --- install ----------------------------------------------------------------
Invoke-Step 'Installing backend packages' {
    & $python -m pip install --quiet --disable-pip-version-check -r (Join-Path $backend 'requirements.txt') -r (Join-Path $backend 'requirements-collector.txt')
}
$envFile = Join-Path $backend '.env'
if (-not (Test-Path $envFile)) {
    Push-Location $backend
    try { Invoke-Step 'Creating private keys' { & $python -m app.first_run } } finally { Pop-Location }
} elseif (-not (Select-String -Path $envFile -Pattern '^NS_INGEST_KEY=.+' -Quiet)) {
    Write-Host "`nKept your existing backend\.env. It has no NS_INGEST_KEY, which live mode with sign-in needs (see README)." -ForegroundColor Yellow
}
Push-Location $frontend
try {
    Invoke-Step 'Installing web packages' { npm.cmd ci --no-audit --no-fund --loglevel=error }
    Invoke-Step 'Building the web app' { npm.cmd run build }
} finally { Pop-Location }

Write-Host "`nSetup complete." -ForegroundColor Green
if (-not (Test-Path "$env:WINDIR\System32\Npcap")) {
    Write-Host 'To monitor real traffic, also install Npcap (free for personal use): https://npcap.com/#download' -ForegroundColor Yellow
}
& (Join-Path $root 'create-shortcut.ps1')
Write-Host 'Open NIDS with the "NIDS" icon on your desktop, create your account, then press Run.'
exit 0
