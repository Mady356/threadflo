[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$Installer,
  [Parameter(Mandatory)][string]$Engine,
  [Parameter(Mandatory)][string]$Desktop,
  [Parameter(Mandatory)][string]$Uninstaller,
  [Parameter(Mandatory)][string]$SignTool,
  [Parameter(Mandatory)][string]$Publisher,
  [Parameter(Mandatory)][ValidatePattern('^[0-9A-Fa-f]{40}$')][string]$SignerThumbprint,
  [Parameter(Mandatory)][guid[]]$BusinessIds
)
$ErrorActionPreference = 'Stop'
$root = Join-Path $PSScriptRoot '..'
$version = (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'package.json') -Raw | ConvertFrom-Json).version
if ($BusinessIds.Count -lt 1 -or $version -notmatch '^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$') {
  throw 'A numbered Windows release and at least one approved business are required.'
}
$engineVersion = Select-String -Path (Join-Path $root 'bridge-agent/src-tauri/Cargo.toml') -Pattern ('^version\s*=\s*"' + [regex]::Escape($version) + '"')
if (!$engineVersion) { throw 'Desktop and engine versions must match.' }

$expectedNames = @(
  "Threadflo Bridge Setup $version.exe",
  'threadflo-bridge.exe',
  'Threadflo Bridge.exe',
  'Uninstall Threadflo Bridge.exe'
)
$expectedArtifacts = @($Installer, $Engine, $Desktop, $Uninstaller)
for ($index = 0; $index -lt $expectedArtifacts.Count; $index++) {
  $artifact = Get-Item -LiteralPath $expectedArtifacts[$index]
  if ($artifact.Name -cne $expectedNames[$index]) { throw "Unexpected artifact: $($artifact.Name)" }
  $signature = Get-AuthenticodeSignature -LiteralPath $artifact.FullName
  if ($signature.Status -ne 'Valid' -or !$signature.TimeStamperCertificate -or
      $signature.SignerCertificate.Thumbprint -ne $SignerThumbprint -or
      $signature.SignerCertificate.Subject -cne $Publisher) {
    throw "Trusted timestamped publisher verification failed: $($artifact.Name)"
  }
  & $SignTool verify /pa /all /tw $artifact.FullName | Out-Host
  if ($LASTEXITCODE -ne 0) { throw "SignTool verification failed: $($artifact.Name)" }
}
$hash = (Get-FileHash -LiteralPath $Installer -Algorithm SHA256).Hash.ToLowerInvariant()
@{
  version = $version
  sha256 = $hash
  publisher = $Publisher
  businessIds = @($BusinessIds | ForEach-Object { $_.ToString() })
} | ConvertTo-Json -Compress
