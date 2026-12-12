# Run syntax and unit tests on the local handoff after `npm ci`.
$ErrorActionPreference = 'Stop'
Set-Location (Resolve-Path (Join-Path $PSScriptRoot '..'))
if (-not (Test-Path 'node_modules/@napi-rs/canvas')) {
    Write-Warning 'Canvas test dependency is not installed. Run npm ci before the full tests.'
}
& npm run check
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
& npm test
exit $LASTEXITCODE
