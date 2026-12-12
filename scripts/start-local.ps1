# Start Atelier Motion locally. Run this from PowerShell, no administrator rights required.
$ErrorActionPreference = 'Stop'
Set-Location (Resolve-Path (Join-Path $PSScriptRoot '..'))
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Error 'Node.js was not found. Install a supported Node.js version, then run npm ci and this script again.'
}
if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
    Write-Error 'npm was not found. Repair your Node.js installation.'
}
Write-Host 'Editor URL: http://127.0.0.1:3000/' -ForegroundColor Yellow
Write-Host 'Stop the development server using Ctrl+C.'
npm run dev
