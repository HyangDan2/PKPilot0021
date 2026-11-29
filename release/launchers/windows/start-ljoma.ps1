# LJOMA - Music Visualization Studio v1.0.0-rc2
#
# Same job as start-ljoma.bat, with PowerShell's own process handling so the
# two servers can be stopped together with Stop-Process.
#
# Requires: Node.js 20.10+ on PATH (or $env:NODE), FFmpeg on PATH (or $env:FFMPEG).

$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location (Join-Path $here '..\..')

$node = if ($env:NODE) { $env:NODE } else { 'node' }
if (-not (Get-Command $node -ErrorAction SilentlyContinue)) {
  Write-Host 'Node.js was not found. Install Node.js 20.10 or newer from https://nodejs.org'
  Read-Host 'Press Enter to close'
  exit 1
}

$companionPort = if ($env:LJOMA_PORT) { $env:LJOMA_PORT } else { 8765 }
$studioPort = if ($env:LJOMA_STUDIO_PORT) { $env:LJOMA_STUDIO_PORT } else { 4177 }

if (-not (Get-Command ffmpeg -ErrorAction SilentlyContinue) -and -not $env:FFMPEG) {
  Write-Host 'FFmpeg was not found. The Studio opens, but rendering needs it - see docs\FFMPEG.md'
}

Write-Host 'LJOMA v1.0.0-rc2'
$studio = Start-Process -FilePath $node -ArgumentList @('release/serve-studio.mjs', '--port', $studioPort) -PassThru -WindowStyle Minimized
$companion = Start-Process -FilePath $node -ArgumentList @('companion/dist/companion.mjs', 'serve', '--port', $companionPort) -PassThru -WindowStyle Minimized

Start-Sleep -Seconds 2
$url = "http://127.0.0.1:$studioPort/PKPilot0021/?companion=http://127.0.0.1:$companionPort"
Write-Host "Studio: $url"
Start-Process $url

Write-Host 'Press Enter to stop LJOMA (both servers close).'
Read-Host | Out-Null
Stop-Process -Id $studio.Id, $companion.Id -ErrorAction SilentlyContinue
