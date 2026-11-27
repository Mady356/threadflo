$ErrorActionPreference = 'Stop'
if ([Environment]::OSVersion.Platform -ne 'Win32NT') { throw 'Build on Windows; a Mac helper is not a Windows engine.' }
Push-Location (Join-Path $PSScriptRoot '..')
try {
  npm ci
  if ($LASTEXITCODE -ne 0) { throw 'Root npm install failed' }
  npx tsc --noEmit
  if ($LASTEXITCODE -ne 0) { throw 'Application type checks failed' }
  npm run test:bridge
  if ($LASTEXITCODE -ne 0) { throw 'Bridge regression tests failed' }
  node --import tsx scripts/bridge-desktop-print-tests.ts
  if ($LASTEXITCODE -ne 0) { throw 'Desktop print review tests failed' }
  node scripts/bridge-automation-tests.mjs
  if ($LASTEXITCODE -ne 0) { throw 'Automatic sync database tests failed' }
  cargo test --locked --manifest-path bridge-agent/src-tauri/Cargo.toml
  if ($LASTEXITCODE -ne 0) { throw 'Native regression tests failed' }
  cargo build --locked --manifest-path bridge-agent/src-tauri/Cargo.toml
  if ($LASTEXITCODE -ne 0) { throw 'Native development engine build failed' }
  npm ci --prefix bridge-desktop
  if ($LASTEXITCODE -ne 0) { throw 'Desktop npm install failed' }
  npm --prefix bridge-desktop run test
  if ($LASTEXITCODE -ne 0) { throw 'Desktop tests failed' }
  npx playwright install chromium
  if ($LASTEXITCODE -ne 0) { throw 'Desktop test browser install failed' }
  npm --prefix bridge-desktop run test:ui
  if ($LASTEXITCODE -ne 0) { throw 'Desktop renderer tests failed' }
  npm --prefix bridge-desktop run test:electron
  if ($LASTEXITCODE -ne 0) { throw 'Electron/native smoke test failed' }
  cargo build --locked --release --manifest-path bridge-agent/src-tauri/Cargo.toml
  if ($LASTEXITCODE -ne 0) { throw 'Native release engine build failed' }
  npm --prefix bridge-desktop run pack:win -- --publish never
  if ($LASTEXITCODE -ne 0) { throw 'Installer build failed' }
  Get-ChildItem bridge-desktop/release/*.exe | Get-FileHash -Algorithm SHA256 | Format-List
} finally { Pop-Location }
