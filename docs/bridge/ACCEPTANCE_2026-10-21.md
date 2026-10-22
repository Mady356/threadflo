# Threadflo Bridge acceptance — 21 October 2026

**Result: Windows CI, the 0.3.0 VM upgrade and automatic purchase rollout passed;
source is on main. Signed public release remains incomplete.**

Live checks used only **Threadflo Testing fake** and **Threadflo Test Textiles**
on the existing Azure Windows Server 2025 VM, as requested by the owner.
Company GUID: `b8bf8f00-fd50-47ae-b192-cba84bdc9f35`.
The installed desktop and native engine are now **0.3.0**.

## Automation, identity and scope

- Automation was enabled through the guarded `bridge_set_automation` operation
  at 17:30:13 PDT (`2026-10-22T00:30:13Z`), with the existing approved identity
  baseline and immutable store binding. It remains enabled.
- The exact company's health and nine-ledger reads completed through Bridge.
- Approved customer, supplier and product identities were reused. No new
  operational purchase, replacement sale, payment or external message was made.
- Tally persists an imported voucher's external REMOTEID in **RemoteGUID**,
  separately from its local GUID. The old `$RemoteID` filter incorrectly
  returned zero for a successfully created voucher.
- The corrected, company-fenced `$RemoteGUID` lookup found each original
  voucher once. A deliberately absent external identity returned zero.
  No financial resend or voucher alteration was needed to repair identity lookup.
- Old zero-match reconciliation results cannot authorize a resend. A fresh
  result from the corrected lookup, unchanged connection scope and explicit
  user action are required; expired proofs are rejected.
- Read-only job `860f350a-e286-4f5b-8e7a-22e6d4bfd792` deliberately supplied a
  different expected company GUID. The native engine rejected it with
  `tally_company_mismatch`; the correctly pinned health check recovered.
  No other company was opened and no financial request was sent in this check.

## Existing sale and replay — pass

The original draft `73a26ce4-16a7-4b94-b936-7548e2fa3d13` was confirmed once
through the canonical sales service, event
`7c94d081-7cf0-4d52-84e2-7bd1e2d8a84a`, revision 1 → 2. It contains one
TEST Linen Kurta at ₹210 including 5% GST (₹200 taxable, ₹5 CGST, ₹5 SGST),
dated 1 October 2026 for Educational Mode, on account with no receipt/payment.

| Evidence | Result |
| --- | --- |
| Automatic export job | `8ad20efa-860a-4d5a-9008-e64fe562c71b`, completed, attempt 1 |
| Tally voucher | Sales number 1, master ID 1, local GUID ending `-00000001` |
| External identity | `threadflo-73a26ce4-16a7-4b94-b936-7548e2fa3d13` |
| Read-back | One match; Bridge Test Customer; `20261001`; `-210.00`; not cancelled |
| Exact canonical-event replay | Returned the existing result; one confirmation, outbox and export job remained |
| Read-back after replay | `c0faf3d5-c8f8-46e0-9498-032e3daf5bd9`, one original voucher |

The outbox's historical `queued` value is not evidence of an unexecuted export;
its linked sync job is completed. No additional export was queued for it.

## Existing purchase and repeat request — pass

Added an owner/admin export action for an already posted purchase. It validates
the saved canonical invoice, exact approved identities, store binding and input
GST mappings, performs a fresh read first, and requires explicit confirmation.
It does not repost stock, create another purchase or record a payment. A durable
key returns the original export after repeated clicks or a lost response.
Unsupported charges, discounts, withholding, reverse charge and rounding are
rejected for accounting review.

The original purchase `f3e40d7a-2825-404c-9af1-c410f88575cd`, supplier invoice
**BRIDGE-TEST-PUR-001**, was exported once using that service. Its confirmed
Threadflo invoice remains unchanged: Bridge Test Supplier, two TEST Linen Kurta
pieces at ₹100, 5% GST, ₹5 CGST + ₹5 SGST, total ₹210, 1 October 2026.

| Evidence | Result |
| --- | --- |
| Fresh absence check | `b3ad032d-d52f-4ffd-afc6-ee5ade0d5523`, zero matches |
| Export job | `7d54f724-44d7-4a66-86d8-3f6186ae9283`, completed, attempt 1 |
| Tally voucher | Purchase number 1, master ID 2, local GUID ending `-00000002` |
| External identity | `threadflo-f3e40d7a-2825-404c-9af1-c410f88575cd` |
| Read-back | `e9bc24ee-8394-4943-8921-0c5a2258f20d`, one match, supplier/date/₹210 correct |
| Repeat export request | Returned the same completed job; no second write or stock receipt |
| Inventory read | `dadc3b29-ddce-4e7e-8972-37298047b422`: closing balance **1 pcs**, matching Threadflo |

Both voucher types use their own automatic number 1. Their distinct master IDs
and external identities identify them. The user's Tally voucher screenshots at
19:54 PDT independently verify the saved item, quantity, rate, accounting
ledger, ₹5 CGST, ₹5 SGST and ₹210 total for both original vouchers.

The purchase screenshot also exposes blank Supplier Invoice No./Date fields;
the original invoice number is present only in narration. The candidate now
includes REFERENCE and REFERENCEDATE for future purchase exports. This header
correction is covered by generated-request tests but still needs live display
acceptance; the existing voucher was not altered or resent to test it.

## Virtual document printing — pass

The old driver test used the spooler's TEXT data type, which Microsoft Print to
PDF rejected with OS error 1804. The original failed job
`390e247b-aabb-40d3-acbd-28423134cdfd` remains unchanged with
`submission_uncertain`; it was not blindly retried or marked successful.

After the user showed an empty Windows queue and confirmed no saved output,
one corrected test used the existing bounded, data-only document rendering path.
Job `2b5fe98a-9216-45af-8df3-b4bbc253cf25` completed at
`2026-10-22T02:31:44Z`, quantity 1, reported printed 1, no error.
The user saved and opened `Documents/Threadflo-Bridge-printer-test.pdf`.
The supplied screenshot and a live desktop capture show one page with the
correct title, fake business, printer, ₹210.00 and rendered Hindi text.
There was no second corrected test submission.

The cloud test action now chooses the document path for document drivers.
The native candidate also handles legacy driver test jobs through that path.
Submission-intent journaling and uncertain-output protections remain enabled.
This certifies virtual PDF output; physical label/printer output remains untested.

## Restart recovery — pass

The first tray-quit attempts left the old native process running. After the
user ended the Bridge processes in Task Manager and reopened Bridge once,
native uptime reset from **7,710 seconds to 1 second** at
`2026-10-22T02:47:33Z`. Pairing, the exact pinned company and enabled automation
survived. Both original financial jobs remained completed at attempt 1.

Post-restart reads completed with the same original identities and master IDs:

- Sale: `56433e4f-9724-4813-b422-2e724aa45ea4`, exactly one, master ID 1.
- Purchase: `4ff3f8dd-3cb5-430b-9787-5af0e6057e9c`, exactly one, master ID 2.
- Inventory: `a77bd5c9-6317-4f04-8c5a-33bc7770fba2`, TEST Linen Kurta **1 pcs**.

This proves recovery after a full process stop on the installed 0.2.0 engine;
it does not establish that the tray menu itself ended the old process.

## Windows CI and installer upgrade — pass

- Windows x64 run [39712734479](https://github.com/Mady356/threadflo/actions/runs/39712734479)
  passed and produced the development installer installed by the user.
  `Threadflo Bridge Setup 0.3.0.exe`: 114,639,438 bytes;
  SHA-256 `cf6d9304ab661abf55d9f11f5513c2abbf06a27108ea6adff5068f5917bf7ae2`.
- Final PR-head run [39714267356](https://github.com/Mady356/threadflo/actions/runs/39714267356)
  also passed at `2026-10-22T03:29:09Z`: 51 Bridge cases, migration/bootstrap,
  automation SQL, 19 native cases, renderer/purchase fixtures, native isolation
  smoke, release engine and NSIS packaging. Its desktop/native source is
  unchanged from the installed artifact; the later code change preserves the
  future cloud purchase reference date.
- Post-merge main run [39717244817](https://github.com/Mady356/threadflo/actions/runs/39717244817)
  passed at 20:51:39 PDT (`2026-10-22T03:51:39Z`), including the complete
  Windows test suite, native release engine, installer and checksum upload.
- The user installed 0.3.0 and reopened it. A fresh native 0.3.0 heartbeat at
  `2026-10-22T03:22:04Z` had uptime 33 seconds. A desktop capture independently
  showed footer v0.3.0, Bridge connected, the same printer and the existing two
  print-history entries (one completed, one failed).
- Pairing, the pinned company GUID and enabled automation survived the upgrade.
  No fresh pairing, master creation, print or financial submission was needed.
- Post-upgrade reads completed at `03:26:27–29Z`: sale job
  `792b217a-dc02-44c4-ac4f-1d5c4ddf8b57` found one original master 1;
  purchase job `446c0f51-b6cc-47e7-9440-e6b30af6a471` found one original master 2;
  inventory job `7542fab5-342c-40a6-87b6-7594eedb68ce` returned **1 pcs**.
  Both original financial jobs remained completed at attempt 1.
- [PR #10](https://github.com/Mady356/threadflo/pull/10) merged to main as
  `73420779708a7e35d6bb63be6c8899bcf43f5e0b` after all PR checks passed,
  following the owner's explicit request to push the changes.

## Server rollout and release limits

- The production deployment `dpl_6MWeV9t2ALTc8M7qJG2PswvtDshZ` reached READY
  at `2026-10-22T03:33:25Z` for main commit `7342077`, with `app.threadflo.in`
  and `print.threadflo.in` assigned. Eighteen authenticated native workspace
  POST requests between `03:33:46Z` and `03:36:36Z` all returned HTTP 200.
  The new purchase endpoint rejects unauthenticated requests with HTTP 401.
- The deployed poll/result flow completed another read-only pass at
  `03:37:36–38Z`: sale `273ea775-216c-4167-9be7-4122e1231aba` found one
  master 1, purchase `cae6d1f0-9151-4aa8-af56-57b63645fe1b` found one
  master 2, and stock `e0e79764-11d7-4f0c-af2c-b07477560305` remained **1 pcs**.
  Their external IDs, alter IDs, dates, parties and ₹210 amounts were unchanged.
- The final `03:38:28Z` audit found one sale confirmation, one sale outbox,
  the original confirmed purchase, exactly two completed financial jobs at
  attempt 1, and the same two print-history entries. Calling the purchase
  service with `confirm=false` returned the original completed purchase job;
  it queued no additional financial request. This service check is distinct
  from an authenticated browser test of the new purchase endpoint.
- Before deployment, the candidate's workspace read and setup preparation
  passed against the existing fake-business binding: one configured connection,
  zero pending identity reviews and nine ledgers. Reusing the three approved
  identity links left their IDs and decisions unchanged.
- Compatible setup helper RPCs already exist on this database. The preflight
  did not apply migration 070 or claim that its migration version is recorded.
  Fresh-database/bootstrap and reapply behavior passed PostgreSQL tests.
- The owner confirmed **no signing certificate is available**. The candidate
  remains an unsigned development installer. Signed install, SmartScreen,
  update and rollback acceptance cannot be claimed. Signing policy was not
  weakened to bypass this gate. See [the signing handoff](CODE_SIGNING.md).
- This upgrade preserved an already configured connection. It does not certify
  a fresh live pairing or every new onboarding decision. Those paths have
  automated renderer, service and SQL coverage.
- Desktop captures work intermittently, but input fails with
  `noWindowsAvailable`; Chrome tab control also times out. The owner was asked
  to leave ERP Connections open. A live capture then verified the quiet
  **TallyPrime — Connected — Threadflo Test Textiles** card, Bridge connected
  and footer **v0.3.0**, with no setup prompt. This accepts the preserved
  connection's rendered ERP screen against the deployed server.
  The owner also confirmed that the existing purchase's authenticated sheet
  showed it had been sent to Tally. The original export identity remained the
  only purchase write. The follow-up automatic flow is recorded below.

## Automatic purchase posting follow-up

The owner requested automatic export rather than relying on an Export button.
Migration 071 captures a newly posted purchase in `bridge_purchase_outbox`
within the posting transaction. Received/unposted purchases and historical
posted purchases are not backfilled. The trigger checks the enabled exact
company/store binding, baseline and current owner/admin approval.

The existing paired-device poll drains this durable queue. It validates the
saved canonical invoice and approved identities/mappings, reads Tally first,
then queues one purchase export using the same persistent key as manual
recovery. Expired reads may be refreshed; uncertain financial writes are never
automatically resent. Opt-out pauses queued automatic purchase jobs and the
dispatch path rechecks owner authority and company scope.

The purchase screen reads status automatically, including queued, sent and
review states. Its GET request cannot post, enqueue an export or change stock.
An owner can explicitly review a blocked export. Late photo enrichment does
not invalidate unchanged accounting terms.

Local validation passed: Bridge service/bootstrap regressions, actual PostgreSQL
trigger capture/rollback/replay and opt-out tests, TypeScript, targeted lint,
and renderer fixtures on desktop/mobile. The automatic-status fixture reached
Sent to Tally without clicks or browser writes. Browser plugin was unavailable;
these are isolated Playwright fixtures, distinct from the live VM evidence.

Migration 071's table is visible in production. A single explicit verification
queue row `c7a637d0-5113-4515-aa25-939489d41d47` was staged for the already
exported test purchase, with the original completed job asserted first. It
does not repost the invoice, receive stock or create another financial job.
By `04:21:43Z`, the deployed worker had automatically adopted that row, linking the
original completed job `7d54f724-44d7-4a66-86d8-3f6186ae9283`. The status service
returned `automatic: true`, `completed` and the same original job ID. The
outbox's `queued` state records this handoff; the linked job establishes that
the export is complete.

Production deployment `dpl_9Wp5msejnEVSmt4xeaN6oJpn2V8o` for main commit
`3773d74586c8195bb7f1677d57a8f7a6cda2879d` reached READY at `04:23:39Z`, with
the app and print domains assigned. An authenticated
`GET /api/bridge/erp/purchases` returned HTTP 200 at `04:26:35Z`. The owner
refreshed the same purchase page and confirmed **Sent to Tally appeared without
clicking Export**. Status reads explicitly disable caching.

The final read-only pass through the deployed server and installed 0.3.0 engine
completed at `04:24:26–29Z` (21:24 PDT on 21 October):

- Sale `9b7b4f2b-734d-412c-a534-505d2f9b1fdf`: one original voucher, master 1,
  alter 1, Bridge Test Customer, 1 October 2026, ₹210.
- Purchase `3da5a905-cb05-4a73-988d-205fe7275ece`: one original voucher,
  master 2, alter 2, Bridge Test Supplier, 1 October 2026, ₹210.
- Stock `79b5e8ad-40b0-4238-a51e-5478820bf031`: TEST Linen Kurta **1 pcs**.

The `04:45:09Z` audit still found exactly two financial jobs, both original and completed
at attempt 1, one sale confirmation/outbox, the unchanged confirmed purchase,
and two print-history entries. No new voucher, stock receipt or print was
submitted during this follow-up.

New-posting trigger behavior was exercised transactionally in the PostgreSQL
tests. The live proof deliberately reused an existing exported purchase; it
does not claim a new live posting or inspection of migration-history records.
Automatic posting needs Bridge and Tally available and the approved company,
identities and accounting mappings intact. Blocked reads, mapping failures or
uncertain financial outcomes require review rather than a blind resend.

The follow-up changes server services, SQL and the rendered UI. Native-engine
and Electron runtime source is unchanged from the installer already tested on
the VM; the new live worker used that installed 0.3.0 engine. The expanded
purchase/input-GST mapping controls have automated renderer coverage, rather
than a new live setup or financial submission.

Windows main run [39721564120](https://github.com/Mady356/threadflo/actions/runs/39721564120)
for automatic posting commit `89b41a8` passed at `04:42:22Z`. Final main run
[39721861669](https://github.com/Mady356/threadflo/actions/runs/39721861669)
for `3773d74` passed at **21:44:06 PDT** (`2026-10-22T04:44:06Z`). Its logs
confirm 51/51 Bridge cases, PostgreSQL migration/bootstrap, purchase posting
capture/rollback/replay and opt-out/resume, 19 native tests, desktop policy and
version tests, renderer and automatic-status fixtures, Electron/native smoke,
release engine and NSIS installer packaging. Artifact `12402044259` contains
the final development installer and checksum file. Installer SHA-256:
`e57f3039faccf9bdecb54acaa89c99c0203bb0420fdaeb18746171776d1a5b72`.
This installer remains unsigned; CI success does not supply a signing identity.

These results do not establish readiness for unsigned public distribution,
Windows 10/11 or physical printers.

## Local candidate validation

Pairing requests only a code. The desktop uses Purchase colors and guides
company selection, sequential identity review and accounting mappings before
returning directly to the quiet connected card. The authenticated store binds
through a validated inventory location; the desktop cannot choose a store.

Passed: **51 Bridge regression cases**, real PostgreSQL migration/bootstrap
and identity-safety checks, automation SQL tests, **19 native tests** and native
build, TypeScript, targeted lint (no errors; three existing PurchaseEntry
warnings), desktop policy/version tests, renderer interaction/responsive
fixtures, purchase-export response-loss/repeat fixtures, and Electron/native
isolation smoke with both versions **0.3.0**.

Migration 070 can be reapplied over compatible pre-existing helper functions;
its real PostgreSQL test preserves an approved identity without another master.
Simulated renderer screenshots are distinct from the live evidence above.
