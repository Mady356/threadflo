# Threadflo Bridge desktop acceptance guide

Status: ready for isolated Windows/Tally acceptance; not a production release.

## Packaged architecture

The Windows app is Electron (`bridge-desktop`) plus the Rust Bridge engine
(`bridge-agent/src-tauri`) as an embedded sidecar. Electron supplies the local
UI, tray and updater boundary. Rust owns credentials, durable queues, printers,
Tally HTTP and Threadflo communication. The two processes use private bounded
JSON lines over stdin/stdout and expose no localhost listener.

Bridge 0.2.0 supports raw label printing and A4/A5 data-only document printing
through compatible installed Windows drivers. Print submission is durable and
fail-closed: if the result is uncertain, inspect the OS queue and physical
output before explicitly reprinting.

Tally vouchers carry `REMOTEID="threadflo-{localId}"`. A timeout or incomplete
response is never automatically resent. The desktop offers an explicit
read-back: no match permits a confirmed retry, one exact match completes the
original job by linking it, and multiple/conflicting matches require review.
Every request remains fenced to the selected company GUID.

## Windows x64 acceptance checklist

1. Build with `bridge-desktop/build-windows.ps1` or download the development
   artifact from the Windows workflow. Verify the published SHA-256 checksum.
2. Install as a normal user on clean Windows 10/11 x64. Verify single instance,
   close-to-tray, explicit Quit, launch-at-login, restart and 100/125/150%
   display scaling.
3. Pair only to an isolated staging business. Confirm diagnostics show the same
   desktop/native version, correct server/environment, device ID, Windows
   version and last heartbeat without a token, secret or credential.
4. Run TallyPrime with its XML/HTTP service enabled and open a disposable test
   company. Select it explicitly and confirm the exact name and GUID.
5. Read/review masters and configure existing ledger mappings. Do not use a live
   accounting company for this pass.
6. Post one sale and one purchase. Verify voucher totals, GST, ledgers, stock and
   `threadflo-{localId}` REMOTEID in Tally, then verify read-back returns exactly
   that voucher.
7. Force three ambiguous-write cases without resending from the UI: zero match
   (explicit retry becomes available), one match (job links without a second
   voucher), and duplicate/conflicting matches (job remains stopped).
8. Replace/open a same-name company with another GUID and verify every read and
   write fails closed before accounting data is sent.
9. Print an actual label batch and A4/A5 documents. Check wrapping, GST values,
   rupee/Hindi glyphs, margins, QR scanning and incompatible-printer refusal.
10. Interrupt Tally/network and terminate Bridge during print and ERP work.
    Confirm restart does not duplicate uncertain financial writes or prints.

Record OS/Tally versions, installer hash, screenshots/log excerpts with secrets
removed, voucher IDs, print results and every deviation.

## Automated verification before packaging

```sh
npm run test:bridge
node scripts/bridge-automation-tests.mjs
cargo test --locked --manifest-path bridge-agent/src-tauri/Cargo.toml
npm --prefix bridge-desktop test
npm --prefix bridge-desktop run test:ui
npm --prefix bridge-desktop run test:electron
```

The Windows workflow builds the `x86_64-pc-windows-msvc` engine, verifies its PE
architecture, creates an x64 NSIS installer and publishes SHA-256 checksums.

## Production gates

Passing automated tests or this isolated checklist is not production approval.
Production additionally requires reviewed migration deployment, code signing,
SmartScreen/update/rollback validation, production configuration and dependency
review, plus authorised live-accounting and hardware sign-off.

ODBC, Success ERP exchange, additional providers and new normal Threadflo
workflows are intentionally excluded from this pass.
