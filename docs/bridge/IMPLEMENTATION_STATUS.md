# Threadflo Bridge implementation status

Bridge 0.5.0 development implementation. Financial and existing-shop VM acceptance passed, including approved snapshot/master-link replays and real-data browser checks. Windows installer CI passed; the main source update is accompanied by the acceptance record. Customer release gates remain open.

## Implemented and verified

| Area | Current implementation / evidence |
| --- | --- |
| Desktop | Electron window/tray, sandboxed renderer and narrow preload API; paired 0.5.0 upgrade verified on the existing Server 2025 VM |
| Native engine | Rust sidecar for credentials, encrypted queues, cloud polling, Windows printing and GUID-fenced Tally transport |
| Printing | ZPL/TSPL plus data-only documents; virtual PDF passed, uncertain output requires review |
| Tally identity | Company GUID, device, host/port and immutable connection scope fence dispatch and application |
| Financial integration | Automatic canonical sales/purchases, customer collections both directions, customer refunds, supplier payments, sales credit notes and purchase debit notes |
| Existing shop | Company, groups, ledgers, items, godowns, units, stock groups/categories, voucher types, cost centres, full voucher history, outstanding bills and item batches/location balances |
| Reconciliation | Two complete source passes; original voucher party/date/line/ledger/bill checks; party balances, on-account amounts and stock differences |
| Import | Reviewed reference baseline plus explicit source-GUID links or one-time master creation; historical stock and money effects are not replayed |
| Duplicate safety | Immutable source pages, stable request/job identities, SQL locks and cross-scan canonical links; live approval and four existing-master link replays passed |
| Diagnostics | Version/server/device/Windows/Tally/company/heartbeat information, excluding secrets |
| CI | Windows x64 MSVC tests, renderer/Electron/native checks, NSIS package and checksum artifact |

See [financial acceptance](ACCEPTANCE_2026-10-23.md), [shop import acceptance](ACCEPTANCE_SHOP_IMPORT_2026-10-24.md), and [import scope/limits](SHOP_IMPORT.md) for exact evidence. The shop scan read 75 native objects with 56 checks; all eight existing vouchers reconciled, stock remained one and the supplier bill remained ₹55. Operational row hashes were unchanged.

## Before customer release

- Trusted Windows signing and publisher configuration; signed clean install, upgrade, update, rejection and rollback tests.
- Windows 10/11 x64 installation, startup, scaling, secure-storage and recovery checks. Server 2025 evidence is recorded separately.
- Physical ZPL/TSPL and Windows-driver document output, including interruption/unplug recovery.
- Representative larger shops, locations/units/opening differences, and any promised multi-currency/custom voucher configurations.
- Production configuration/dependency review and customer accounting/printing sign-off.

A successful source merge is not a signed public release. Development updates remain disabled. [Signing requirements](CODE_SIGNING.md) describe the publisher inputs.

## Safety boundaries

Confirmed purchases and sales enter the existing outbox on their own. Recorded purchase and sale screens show Queued, Synced, Needs attention, or Not connected. They do not offer a Send to Tally action. Changed company/device scope blocks work. Uncertain financial writes require read-back and are never automatically resent. Partial/drifting/oversized shop scans do not replace the published baseline. Source data is preserved; unsupported or missing fields are not fabricated. OS queue acceptance does not certify physical output. ODBC, Success ERP exchange and other accounting providers are outside this scope.
