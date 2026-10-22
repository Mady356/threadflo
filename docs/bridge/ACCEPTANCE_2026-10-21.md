# Threadflo Bridge acceptance — 21 October 2026

**Result: functional checks substantially passed; production release and main push withheld.**

Live checks used only **Threadflo Testing fake** and **Threadflo Test Textiles**
on the existing Azure Windows Server 2025 VM, as requested by the owner.
Company GUID: `b8bf8f00-fd50-47ae-b192-cba84bdc9f35`.
The installed desktop/engine are 0.2.0; the local candidate is 0.3.0.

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

## Release gates still incomplete

- The redesigned 0.3.0 Windows installer has not yet been installed and
  accepted on the authorized Server 2025 VM. Local fixtures and macOS smoke
  tests do not certify its Windows installation or interactive onboarding.
  The draft PR builds a development candidate; coordinate its installation
  with the matching server deployment before testing the redesigned live flow.
- The owner confirmed **no signing certificate is available**. The candidate
  remains an unsigned development installer. Signed install, SmartScreen,
  update and rollback acceptance cannot be claimed. Signing policy was not
  weakened to bypass this gate.
- Required migration 070 and the server changes need an explicit deployment
  before the full redesigned live flow can be certified. This session did not
  apply a live schema migration or deploy the server. Corrected read plans,
  purchase export and PDF test were executed from the candidate service source
  through the existing production job queue, in the authorized fake business.
- Desktop captures work intermittently, but input fails with
  `noWindowsAvailable`; direct UI completion requires recovery or user input.

Main remains unchanged. These results do not establish production readiness.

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
