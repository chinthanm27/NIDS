# Starts the NIDS API and web app in the background (no windows). Run it through start-live.cmd.
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$backend = Join-Path $root 'backend'
$frontend = Join-Path $root 'frontend'
# the downloadable package brings its own Python and Node; a source checkout uses what setup.cmd installed
$packaged = Test-Path (Join-Path $root 'python\python.exe')
if ($packaged) {
    $python = Join-Path $root 'python\python.exe'
    $node = Join-Path $root 'node\node.exe'
    $webArgs = "`"$(Join-Path $frontend 'server.js')`""
    $built = Join-Path $frontend 'server.js'
} else {
    $python = Join-Path $backend '.venv\Scripts\python.exe'
    $node = 'node.exe'
    $webArgs = "`"$(Join-Path $frontend 'node_modules\next\dist\bin\next')`" start -H 127.0.0.1 -p 3000"
    $built = Join-Path $frontend '.next\BUILD_ID'
}
$logs = Join-Path $backend 'logs'

function Test-Url($url) { curl.exe -sf -m 3 -o NUL $url; return $LASTEXITCODE -eq 0 }
function Test-Port($port) { [bool](Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) }
function Test-Ready { (Test-Url 'http://127.0.0.1:8000/api/health') -and (Test-Url 'http://127.0.0.1:3000/login') }
function Open-App { if (-not $env:NS_NO_BROWSER) { Start-Process 'http://localhost:3000/login' } }

foreach ($needed in $python, (Join-Path $backend '.env'), $built) {
    if (-not (Test-Path $needed)) { Write-Host 'NIDS is not installed yet. Run the installer first.'; exit 1 }
}
if (Test-Ready) { Write-Host 'NIDS is already running.'; Open-App; exit 0 }
if ((Test-Port 8000) -or (Test-Port 3000)) {
    Write-Host 'Port 8000 or 3000 is in use. Run stop-live.cmd, or close the program using that port, then try again.'
    exit 1
}

Write-Host 'Starting NIDS...'
New-Item -ItemType Directory -Force -Path $logs | Out-Null
$env:NS_LOCAL_MONITOR = 'true'  # lets signed-in users press Run in the app
$api = Start-Process $python -ArgumentList '-m uvicorn app.main:app --host 127.0.0.1 --port 8000 --no-access-log' `
    -WorkingDirectory $backend -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput (Join-Path $logs 'api.out.log') -RedirectStandardError (Join-Path $logs 'api.log')
$env:HOSTNAME = '127.0.0.1'; $env:PORT = '3000'; $env:NODE_ENV = 'production'
$web = Start-Process (Get-Command $node).Source -ArgumentList $webArgs `
    -WorkingDirectory $frontend -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput (Join-Path $logs 'web.out.log') -RedirectStandardError (Join-Path $logs 'web.log')

$end = (Get-Date).AddSeconds(90)
while (-not (Test-Ready)) {
    if ($api.HasExited -or $web.HasExited -or (Get-Date) -gt $end) {
        Write-Host "NIDS did not start. The reason should be in $logs (api.log and web.log)."
        & (Join-Path $root 'stop-live.ps1') | Out-Null
        exit 1
    }
    Start-Sleep -Milliseconds 500
}
Open-App
exit 0
