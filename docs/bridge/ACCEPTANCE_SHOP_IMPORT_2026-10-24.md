# Existing-shop import acceptance — 24 October 2026

Bridge 0.5.0, Threadflo Testing fake → Threadflo Test Textiles, existing Azure Windows Server 2025 VM. Live read, reconciliation, reference-baseline approval, repeated-scan reuse and real-data browser checks passed. Windows installer CI passed at `ec8dd23`; the later server-only device scheduling fix passed SQL regression and a fresh VM scan. The final responsive source-row adjustment passed real-data browser checks. The complete functional source is on main at `7ddc0a8`; its post-push Windows CI passed.

## Evidence and scope

Migration 075 was explicitly applied by the owner. After preview validation, the owner explicitly approved the production deployment needed by the existing paired VM. The initial accepted server source was `ec8dd23`. The final server-only worker fix is `f2cafe0`, deployment `dpl_9wqCFKpDuuCLg6gtk9pbHYUPvjzn`, verified at app.threadflo.in before the second accepted scan. No device credentials or user sessions were minted or extracted.

The owner installed the unsigned 0.5.0 candidate from [Windows CI 40068175319](https://github.com/Mady356/threadflo/actions/runs/40068175319), built at `22ef093`. Its artifact ZIP matched the GitHub SHA-256 digest, and the executable matched the included CI checksum: `ac701bc1e1804a0f3a65e2ceb9d711cb7ae5cb630a973bcdfb647561aba864ce`. Later changes affect server native-field reading/reconciliation, device scheduling and tests, plus automatic height/padding for long source-identity rows. The native engine and desktop IPC/transport inputs are unchanged. The final row presentation was checked separately in the browser with real approved data. At `2026-10-24T06:50:46.817Z`, the heartbeat reported version 0.5.0 and four seconds uptime, with the same device and exact company GUID.

The first approved scan is `93f7edff-331a-4381-a053-37414dad46a2`, as of 23 October 2026, verified at `2026-10-24T07:10:10.208Z`. A fresh scan through the final device-isolated worker, `1a0d1760-cb85-4572-ab74-fcf79e63fcf4`, passed at `2026-10-24T07:31:58.811Z` and became the published head. Each completed 56 native read checks across two passes and retained 75 source objects. Both produced the exact same reconciliation report hash. Report SHA-256: `a4fc232716c855edb60eb6f9b5642907a7e367b1b7a3425a3674ec164cc169c0`.

| Dataset | Objects |
| --- | ---: |
| Company | 1 |
| Account groups | 28 |
| Ledgers / parties / accounts | 9 |
| Stock items | 1 |
| Godowns | 1 |
| Units | 1 |
| Voucher types | 24 |
| Vouchers | 8 |
| Outstanding bills | 1 |
| Item batches / location balances | 1 |
| Stock groups, stock categories, cost centres | 0 each |

The company, account hierarchy, native master details and complete voucher objects were retained with source identities and versions. Nested bill, ledger and inventory allocations remain available as evidence. An absent contact, GST or other source field remains unavailable rather than being invented.

## Reconciliation and duplicate protection

All eight existing Threadflo vouchers were found exactly once and matched the saved original party, date, quantities, rates, ledger amounts and bill references: one Sales, one Purchase, two Receipts, two Payments, one Credit Note and one Debit Note. There were zero blocking issues. No financial write was resent.

The supplier ledger and bill `BRIDGE-TEST-PUR-001` both close at ₹55, with no on-account difference. The customer closes at zero. TEST Linen Kurta closes at one piece in Main Location / Primary Batch; current Threadflo stock is also one, with a zero difference.

The approved reference baseline was published only after these checks. Customer, supplier and product source GUIDs were linked to their previously reviewed canonical records; Main Location was explicitly linked to the existing Main Store Floor in the same paired entity. Each of the four links was called twice and returned the same canonical ID. No canonical master was created or overwritten.

Scan start and approval were each repeated against the same persisted request identity. At `2026-10-24T07:11:38.238Z`, the same 56 tasks and 75 source objects remained. Full-row hashes of the eight original financial-write jobs, three sales receipts, supplier payment, purchase return, inventory-unit rows, customer, supplier and product remained unchanged from the pre-scan baseline. The location rows also remained unchanged across linking. Physical/financial effects were not replayed. The final scan repeated approval and all master links again at `2026-10-24T07:33:54.889Z`; there are exactly four global source-to-canonical links across both approved scans, rather than another set of masters or links.

## Live issues fixed before approval

Three earlier read-only attempts remain as failed/conflict audit records and were never approved:

- Native aggregate collections use an `OBJECT` with the requested summary methods. Strict parsing now recognizes that shape and still rejects unrelated/missing summary fields.
- Wildcard exports omit computed methods. Source GUID/MasterID/ALTERID and required balances, stock totals and voucher AMOUNT are now explicitly fetched. Page-range checks remain enforced.
- Tally exports a complete flattened GL list, while the saved invoice request keeps sales/purchase accounting allocations under inventory lines. Reconciliation compares those equivalent facts once. Changed ledger names, amounts, party/date, quantities and bill allocations continue to fail.

## Automated and UI checks

- 62/62 Bridge service tests pass, including native summary parsing, computed-field paging and inventory-accounting GL normalization with conflict regressions.
- Actual PostgreSQL-compatible migration/service tests pass for immutable pages, tenant/role/GUID fencing, complete two-pass reads, content drift, overlapping workers, replay and existing canonical master reuse. A regression with two earlier offline-device runs proves those scans cannot starve the current paired device.
- Application production builds pass. Changed-file lint passes.
- All desktop renderer fixtures pass, including source search/details, lost-response replay, baseline review, existing-master linking and desktop/mobile layouts. These use simulated adapters and do not replace VM evidence.
- [Windows CI 40072764401](https://github.com/Mady356/threadflo/actions/runs/40072764401) passed at `ec8dd23`: 62 service tests, SQL tests, 19 native tests, renderer fixtures, Electron/native smoke, NSIS packaging and artifact upload.
- At `2026-10-24T07:36:11.325Z`, the actual ShopImport component passed desktop/390px browser checks backed by the real approved snapshot and actual shop-read service. It verified 56/56 reads, eight linked vouchers, the ₹55 bill, stock one, native source details/search and long bill rows without clipping/overflow or runtime errors. Six service reads and zero writes occurred; the loopback harness rejected all write methods and closed afterward.
- This browser check uses the existing server-side owner context for the named fake business. It does not claim the already-signed-in deployed page was driven: native VM input still fails with `noWindowsAvailable`. The VM screenshot independently showed 0.5.0 connected to Threadflo Test Textiles.
- The owner subsequently confirmed the authenticated deployed shop-data page: customer closing, bills and on-account balances all ₹0; supplier closing and bills ₹55 with ₹0 on account; TEST Linen Kurta one piece and one batch/location row, Threadflo stock one and difference zero; all eight original vouchers linked. This completes the visible deployed UI check through owner confirmation. No further scan, import or posting was requested for this check.
- [Main CI 40075099068](https://github.com/Mady356/threadflo/actions/runs/40075099068) passed at `7ddc0a80a0427e76adb1013cc38547366c6e4cb8`, including the device-isolation SQL regression and final renderer row adjustment: 62 service tests, SQL checks, 19 native tests, all renderer fixtures, Electron/native smoke, NSIS and artifact upload. The downloaded artifact matched GitHub’s ZIP digest and its included installer checksum. Final installer SHA-256: `d289ba0f8653fde0c9a876f10aae9e9e46e7f0bf2fcc858af14ed21f90ced513`.
- The final main installer was checksum-verified; the VM retains the earlier accepted 0.5.0 installer. Its native engine/IPC inputs are identical; the later renderer change only allows long source rows to grow and was tested separately with real data in the browser and main Windows CI.
- app.threadflo.in was verified on exact functional source `7ddc0a8`, deployment `dpl_GMdNTbnwMewx5BofE9S9ePcWwiDM`. Post-deployment verification at `2026-10-24T07:49:22.753Z` again found all eight originals, stock one, supplier bill ₹55 and unchanged operational hashes. The existing financial checks also passed at `07:49:29.280Z`.

## Customer release boundaries

This publishes searchable reference/cutover data and explicitly reviewed master links. Historical vouchers are not converted into new operational sales/purchases; stock and money effects are not replayed. Review location/unit mappings and opening differences before operational cutover. Split or archived companies need their own import. Custom fields, multi-currency and other company-specific voucher shapes need representative acceptance before claiming support.

The test company is small. The reader splits bounded pages and rejects source drift, oversized single objects/parents and evidence sets beyond supported limits rather than publishing a partial baseline. Validate representative larger shops before broad rollout.

Public release still needs trusted Windows signing for the engine/application/installer, signed update and rollback acceptance, Windows 10/11 checks, and real printer acceptance. The Server 2025 and virtual-PDF evidence does not establish those results. See [CODE_SIGNING.md](CODE_SIGNING.md) and [SHOP_IMPORT.md](SHOP_IMPORT.md).
