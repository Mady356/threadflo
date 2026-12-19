# V3 parity verification

## Capability verification on 30 November 2026

All 595 approved states across 34 families pass visual review. The worker payment account, form, review, receipt and settled account have new signed-in captures. The other 15 new comparisons use the normal desktop renderer with a simulated device or provider. All original evidence remains linked in the registry history. The corrected Customer account frame 2965:34571 passes on its own reference. [Family index](README.md) · [Customer account comparison](actual/2965-34571-corrected-auth.png)

| Family | Visual and functional evidence |
| --- | --- |
| Job Worker Master | An owner paid a ₹500 advance, allocated it to an approved ₹1,200 job and paid ₹700 by UPI. An independent run used an ordinary prior payment. The original receipt survived a lost acknowledgement and a reload. ₹900 in pending charges stayed excluded. [Account](actual/2967-38602-worker-advance-auth.png) · [Review](actual/2967-38697-worker-advance-auth.png) · [Receipt](actual/2967-38740-worker-advance-auth.png) |
| Printers and queue | The operator selected two original labels, cancelled and reopened the selection. PostgreSQL confirmed the original template, subset, copies, single child job and unchanged stock on concurrent replay. [Selected labels](actual/2973-98888-device-workflow.png) |
| TallyPrime | The operator selected an inclusive historical date range and reviewed sales, purchases and duplicates. Overlapping imports skipped previously published exact versions and kept changed voucher versions. [Scope](actual/2973-99062-device-workflow.png) · [Review](actual/2973-99089-device-workflow.png) |
| Bridge homes and connections | An authenticated owner granted and revoked a specific device and store in the provider fixture. The desktop selected the second authorized organization. The real SQL rejected changed scope or stale authorization. [Organization selection](actual/2973-98655-device-workflow.png) |
| Zoho Books | Normal desktop navigation reached discovery, unresolved and clear results, all mapping groups, provider read failure, sync activation, activity and an original-job retry. PostgreSQL and the service handler verified device scoping and explicit confirmation. [Discovery](actual/2973-99479-device-workflow.png) · [Exception review](actual/2973-99298-device-workflow.png) · [Retry gate](actual/2973-99431-device-workflow.png) |

All 595 states have functional verification. The last open Purchase state showed permission denial twice, invoked the camera again on Retry, opened and cancelled the upload chooser, then opened Purchase details through Enter manually. Eight additional signed-in owner captures exercise the Zoho settings flow with simulated provider responses. Production readiness has 527 unassessed and 68 externally unverified states. Physical cameras, printing, sharing, installed Windows behavior and live TallyPrime or Zoho delivery require external evidence. [Per-state evidence and dependencies](state-registry.json)


## Final regression results

All 92 recorded checks passed sequentially. They include 69 domain suites, 8 browser suites and 15 focused checks covering the application build, authenticated workflows, Bridge, PostgreSQL, security and registry integrity. The migration check applied all 205 migrations and preserved the populated baseline. Native macOS tests passed 19 of 19. The full More run produced 162 captures at six viewport widths. [Commands, results, durations, log hashes and retests](capability-regressions.json)

The registry validates 706 current rendered evidence links against committed image hashes. It includes 428 states with authenticated local Supabase captures and 8 additional states with signed-in owner captures using simulated Zoho responses. The family index identifies shared implementations and test coverage for equivalent states. [Comparisons by family](README.md)

The stock checks exercised the protected schema, legitimate stock and financial operations, tenant isolation, rollback and idempotent replay. The earlier checkpoint retains the historical pre-remediation test. The garment-model worker and real-garment empirical evaluation were outside this run's coverage. [Earlier checkpoint](remaining-state-regressions.json)

## Remaining-state review on 29 November 2026

All 595 approved states have rendered evidence. Of 34 screen families, 29 pass every visual variant. All 340 Purchase, Production and Sales states retain their visual PASS. Of the 22 outstanding More and Bridge states, two now pass in the normal desktop navigation. The other 20 have specific differences from the approved frames. [Family index and per-state comparisons](README.md)

| Acceptance dimension | Current verdicts |
| --- | --- |
| Visual parity | 575 PASS, 20 PARTIAL, 0 FAIL, 0 BLOCKED |
| Functional verification | 437 VERIFIED, 158 PARTIAL, 0 FAIL, 0 BLOCKED |
| Production readiness | 523 UNASSESSED, 59 UNVERIFIED, 13 BLOCKED |

428 states have evidence labeled authenticated local Supabase. Eight additional Bridge states have signed-in owner-browser evidence with simulated Zoho HTTP responses. Each registry entry identifies the evidence source, route, test and image hash. Offline design components are labeled separately from desktop navigation. [Registry](state-registry.json)

| Screen family | States reviewed | What the comparison established |
| --- | --- | --- |
| Job Worker Master | 5 PARTIAL | The approved-charge account, form, review, original receipt and settled account now render using actual local records. The test paid ₹700 once, kept ₹900 pending, and recovered the original receipt after losing the server acknowledgement. The approved frames also itemize an applied advance. The worker ledger supports prior payments but has no separate advance allocation. [Payment review](actual/2967-38697-approved-job-auth.png) · [Original receipt](actual/2967-38740-approved-job-auth.png) |
| Bridge homes and connections | 1 PARTIAL | The signed-in organization picker required an explicit choice and sent the selected ID. The approved picker is inside the desktop shell. The paired desktop hands selection to the owner browser. [Figma](reference/2973-98655.png) · [Owner picker](actual/2973-98655-owner-workflow.png) |
| Printers and queue | 1 PARTIAL | Reprint confirmation displays the original batch and the unacknowledged remainder with their actual counts. The adapter has no per-label selection command. [Figma](reference/2973-98888.png) · [Reprint confirmation](actual/2973-98888-desktop-workflow.png) |
| TallyPrime | 2 PARTIAL | Snapshot scope and review show the historical records included, source counts and an in-view approval action. Reconciliation and older scans remain accessible. The source supports a snapshot date and dataset totals. The approved date range, separate sales/purchase voucher counts and skipped-duplicate count remain open. [Scope](actual/2973-99062-desktop-workflow.png) · [Review](actual/2973-99089-desktop-workflow.png) |
| Zoho Books | 2 PASS, 11 PARTIAL | The active status and disconnect confirmation match in the normal paired desktop UI. Six other views have signed-in owner evidence for account mapping, activation, activity, issue review and supplier/item links. Five discovery variants have offline component evidence only. The paired status response contains no job list, candidates or suggested mapping set. [Active status](actual/2973-99379-desktop-workflow.png) · [Confirmation](actual/2973-99457-desktop-workflow.png) · [Owner issue review](actual/2973-99431-owner-workflow.png) |

**Backend and adapter capabilities.** The remaining gaps concern worker-advance allocation, individual-label replay, Tally range and voucher summaries, and Zoho native management and discovery. The owner can already review exact identities and submit authorized changes in the browser. Discovery progress, failure and an all-matched verdict require an actual discovery result.

**Hardware and provider verification.** Physical printer output, device receipt sharing, installed Windows behavior and live Tally/Zoho delivery need independent release verification. The worker payment ran against local PostgreSQL. The desktop adapters and Zoho HTTP responses were simulated. No release verdict was promoted on those grounds.

## Regression scope for these changes

The application source was verified at `f636cbd4`. The worker suite checked the ledger after a lost acknowledgement and reopened the exact job and receipt. The full More browser run captured 162 screens at six viewport widths. The owner-browser Zoho suite checked eight states with simulated provider responses. The Bridge build passed all seven renderer suites and its unit tests.

The consolidated run covered 72 repository commands, including operational transactions, stock permissions, migration compatibility and visual contracts. Seven further browser commands covered the cross-module layouts, operational visual regression, retail flows, Purchase workflow and existing Zoho E2E suite. Each suite ran sequentially. The report records the command, result, log digest and any setup retries. [Current regression results](remaining-state-regressions.json)

## Earlier consolidated checkpoint

All 90 checks in the earlier consolidated run passed. Its report records the tested source, including the stock and migration checks, 28 checkout recovery scenarios and the full More browser suite. [Historical consolidated results](final-regressions.json) · [Family test ledger](functional-results.json)

### Family verification history

- The refreshed Customer account frame places Back and the customer identity above Balances. The signed-in screen matches the corrected reference, including the ₹1,050 payable and the two original activity rows. [Corrected Figma export](reference/2965-34571.png) · [Authenticated rendering](actual/2965-34571-corrected-auth.png)
- The Tally synchronization review passed after an explicit Skip for now in setup. All seven Bridge desktop browser suites and the desktop unit suite passed with isolated adapters. [Tally review](actual/2973-99117-skip-reviewed.png)
- The complete More browser regression passed with 162 captures. Signed-in original records and a separate fixture with a ₹700 payable verify the redesigned worker screens. [Populated payment ledger](actual/2967-38602-worker-account-ledger.png)
- Worker history now passes with a signed-in original issue and receipt. Charges & payments shows the branch payable and recorded payments, with a reachable action for the original ledger. Advance allocation and its four dependent states remain open. [Worker history](actual/2965-34822-worker-history-auth.png) · [Worker account](actual/2967-38602-worker-account-auth.png)
- The Sales records, payments, advances and corrections family now passes visual review across every approved variant. The original paid, outstanding and store-credit adjustments exported successfully from the isolated database. [Paid invoice](actual/2960-33174-goods-reviewed.png) · [Store-credit adjustment](actual/2960-33262-goods-reviewed.png)
- Ten advance states passed visual review. A separate browser test against local PostgreSQL recovered a lost acknowledgement, downloaded the saved payout PDF and transferred the remaining advance. The UPI payout variants and stale-balance screen use fixture evidence. [Payout receipt](actual/2959-32202-advance-reviewed.png) · [Transfer review](actual/2959-32287-advance-reviewed.png)
- Three Production records tabs passed with authenticated original records. The signed-in worker history test also passed source navigation and quantity checks. The later worker-history capture records the corrected row spacing. [Orders](actual/2965-33537-originals-auth.png) · [Transfers](actual/2965-33664-originals-auth.png)
- The Employee Master family now covers both compact work profiles as well as management views. The signed-in owner returned to the same employee to edit or view work history.
- All Returns, exchanges and store credit states now pass visual review. The store-credit and exchange regressions captured 30 and 51 screens, respectively, with explicit fixture HTTP provenance. The papers distinguish return funding from actual money received and link to their source records.
- The authenticated Purchase register now shows the date stored on the original invoice. Its scoped read and browser regressions passed, including search restoration, PDF sharing and zero purchase writes.
- Item Master now covers the design and child identities, permanent labels, per-variant price edits and acknowledgements. Two captures use authenticated saved design and extraction records. The remaining nine use the full UI with identified fixture responses. Printer delivery remains independently unverified.
- Six Sales amount-correction states passed visual review against their approved frames. The live PostgreSQL flow verified that a lost response created one original adjustment, and that returning fully credited goods created no second financial effect.
- All Sales Orders, production links and fulfilment variants pass visual review. The last three have authenticated captures of the custom Make/Source editor and original-demand Production Order, with additional browser coverage of media, revisions, drafts and validation.
- Six Sales exchange editor and review variants passed comparison to their boards. The browser exercised 51 states, including stock and payment guards, retained original-operation recovery, pagination and short viewports. These captures use fixture HTTP.
- Unknown payment status passed visual review. A separate local PostgreSQL browser run verified that reconciliation and replay kept the original receipt and one stock effect after a committed response was lost.
- Three historical documents now have direct authenticated evidence. Purchase PDF sharing, the original Sales invoice after a return, and issued production for a partially fulfilled Sales order each passed their end-to-end check.
- Sales Orders gained 16 accepted states across delivery preferences, partial and combined fulfilment, invoice selection and handover. Six were rendered and exercised against isolated Supabase. The remaining branches have independent fixture browser evidence. Existing authenticated evidence also supports both cash and bank payment form variants.
- All 21 Inventory & locations states now have visual and functional acceptance. Worker and catalogue checks verify the same original identifiers, stock, photos and existing-price safeguards after navigation or editing.
- Reviewed existing Sales Order, exchange and More record pairs against their native frames. The populated invoice register now supplements the earlier authenticated empty-branch evidence. The first partial-handover image now shows the loaded screen. Its grouped selection remains open.
- Customer Master now has 16 of 17 visual passes. The two source rows show their own document numbers. Authenticated checks cover optional tax, saved notes, wholesale billing, the original UPI receipt and the unchanged ₹1,050 refund payable. The remaining frame has a heading overlap in Figma.
- Ten godown and movement register states pass with authenticated evidence, including both selected godowns, settled empty states, inline selectors and manual scanner search. Four product-level inventory views remain open. [Grouped stock](actual/2965-38419-register-auth.png) · [Location selection](actual/2965-38530-register-auth.png)
- Bridge ERP home, Tally recovery, Zoho connection states and mobile Connections were compared in the real renderers using simulated adapters. Three earlier component-only verdicts remain open pending a reachable matching surface. [ERP home](actual/2973-98519-connection-review.png) · [Authorization handoff](actual/2973-98635-connection-review.png) · [Mobile directory](actual/2973-98722-connection-review.png)
- All seven customer-owned alteration states pass visual review. The authenticated flow kept the service invoice and physical handover separate, including after cancellation. [Intake](actual/2959-32769-service-auth.png) · [Invoice](actual/2959-32985-service-auth.png) · [Handover](actual/2959-33031-service-auth.png)
- Supplier Master passes across all its variants. The purchase row links the original voucher and shows its quantity. Matching supplier details open the compact duplicate-entry flow. [Purchase voucher](actual/2965-35011-voucher-auth.png) · [Duplicate form](actual/2965-35164-duplicate-auth.png)
- All 21 Sales cart, checkout and invoice-issue states pass visual review. Three independently posted invoices reconciled with local database totals. The 36-state checkout and 28-scenario recovery fixture suites also passed. The stock and tax guards preserved the drafts, and the interrupted checkout reconciled exactly one confirmation. [Wholesale checkout](actual/2956-28217-checkout-auth.png) · [Issued invoice](actual/2956-28924-checkout-auth.png) · [Stock guard](actual/2956-29088-checkout-auth.png) · [Matched barcode](actual/2956-28109-scan-auth.png)
- All 71 Production states pass visual review. The transfer suite verified exact piece selection and cancellation, recovery against the original dispatch, partial and final arrivals, a discrepancy with no stock adjustment, and eight metres dispatched from a 40 m lot. The Production completion-read regressions passed. [Barcode picker](actual/2941-26924-transfer-auth.png) · [Insufficient stock](actual/2941-24844-transfer-auth.png) · [Measured transfer](actual/2941-25684-transfer-auth.png)
- All 21 Job Receive states pass visual review. The split-location receipt persisted ten permanent output barcodes. Seven fixture scenarios additionally checked original-piece selection, material-only returns, partial and complete receipts, two independent issues and recovery after a lost acknowledgement. [Signed-in split location](actual/2941-25852-receive-auth.png) · [Two returned source pieces](actual/2941-25808-receive-fixture.png) · [Multiple issues](actual/2940-24340-receive-fixture.png)
- All eight Job Issue states pass visual review. The signed-in one- and two-order scenarios verified local draft restoration, original source allocations, saved slips, private reference bytes and stock balances after return. The Job Issue browser regression passed for selection, instructions and handover. [Worker picker](actual/2940-22823-issue-auth.png) · [Two-order issue](actual/2940-22881-issue-auth.png) · [Saved slip](actual/2940-23017-issue-auth.png)
- All 113 Purchase states pass visual review. The final 22 return variants cover original-invoice search, selection, notes, unavailable pieces, review and the generated PDF. The authenticated return posted ₹1,575 for three exact pieces. A stale submission left stock unchanged and a retry preserved the original credit. The 20-piece lifecycle, multi-page PDF regression and consolidated Purchase browser suite passed. [Two source locations](actual/2873-92789-return-auth.png) · [Stale selection](actual/2873-92232-return-fixture.png) · [Return document](actual/2873-92370-return-auth.png)
- All 13 supplier, saved-item and manual-entry states pass visual review. Twelve have new authenticated screenshots. Manual attachments retained the typed invoice reference and original PDF bytes across reload. The ambiguous-match sheet resolved the selected variant and kept the supplier-article safeguard. The 25-state article lifecycle, nine-state review suite and full local Purchase lifecycle passed. [Retained invoice](actual/2947-26774-manual-verified.png) · [Contextual match](actual/2873-90870-manual-verified.png) · [Manual review](actual/2873-91580-manual-verified.png)
- All ten Purchase records, corrections and supplier credit note states pass visual review. Eight new authenticated screenshots cover linked and unlinked purchases, amount entry and confirmation, the adjustment document and three supplier credit states. Viewing the signed-in documents preserved the invoice, stock and linked events. [Linked purchase](actual/2947-26863-financial-auth.png) · [Correction review](actual/2931-22722-financial-auth.png) · [Stored credit note](actual/2873-92114-financial-auth.png)
- All 17 receipt, entry, labels and invoice states pass visual review. The signed-in 25-state browser suite and 20-piece lifecycle passed on a prebuilt server. The signed-in missing-HSN check confirmed that an explicit correction is still required. The retail fixture suite passed invalid quantities, print recovery and draft-write ordering. [Tax validation](actual/2873-92892-hsn-confirmed.png) Physical label output remains unverified. [Split receipt](actual/2873-92655-receipt-auth.png) · [Partial labels](actual/2947-26823-receipt-auth.png) · [Full invoice](actual/2873-92712-receipt-auth.png)
- All 22 Purchase review, size, photo and correction states passed visual review. Nine signed-in draft captures cover article hierarchy, 8+4 sizes, split and partial receipts, charges, colour allocation and saved notes. Changing a size required receipt reconfirmation. Three recorded photo exports showed their actual business codes, and opening them preserved stock. A separate signed-in duplicate check verified the original purchase link and zero stock change on dismissing the warning. [Split sizes](actual/2873-92630-review-auth.png) · [Charge editor](actual/2877-59099-review-auth.png) · [Labelled photo](actual/2873-91845-review-auth.png)
- The first broader Purchase rerun stopped while restoring a draft on a cold development server. A fresh signed-in read recovered the same saved draft and its lines. The next run reached receipt, return and document checks before Next restarted at its memory limit. The prebuilt 20-piece rerun passed with the ₹9,240 invoice, one accounting event, ₹1,050 return credit and a replay-safe ₹105 correction. The authenticated 22-state article suite and the consolidated fixture suite also passed. [Duplicate warning](actual/2873-91258-recorded-duplicate-auth.png)
- Twenty-two of 24 Supplier Master states pass visual review. The new supplier account link opened the original ₹15,750 purchase and preserved its ledger. Registered forms retain the original GSTIN and expose its verification status. The purchase subtitle and duplicate-entry form remain open. [Supplier account](actual/2965-35019-supplier-master-auth.png) · [Duplicate match](actual/2965-35176-supplier-master-auth.png) · [Registered record](actual/2965-35200-supplier-master-auth.png)
- Ten of thirteen TallyPrime states pass visual review in the built desktop renderer. The setup verifies explicit company and ledger selection. Two payment modes were changed and reopened from the connected workspace. The two historical import screens and the skipped-history outcome remain open. Live Tally delivery needs separate verification. [Mapping reference](reference/2973-99218.png) · [Grouped review](actual/2973-99218-tally-review.png) · [Payment accounts](actual/2973-99270-tally-review.png)
- All eleven Production Order states pass visual review. The signed-in browser created a single-source plan, a batch preserving both original allocations, and a four-set stock plan. Cancel retained all demand and saving moved zero stock. The active plan showed the issued job and both remaining garments. [Active plan](actual/2941-26054-traceable-connected.png) The three saved records verified the actual job-history endpoint. Source-quantity editing and retry after a lost response passed in the fixture. [Batch form](actual/2941-23944-planned-auth.png) · [Saved batch](actual/2941-25125-planned-auth.png) · [Stock plan](actual/2941-25943-planned-auth.png)
- Eight of nine Bridge printer states pass visual review. Discovery, device purpose, test print and pending-job review were verified in the built renderer with a simulated Windows adapter. Reprinting individual labels and physical printer output remain open. [Pending job design](reference/2973-98860.png) · [Rendered review](actual/2973-98860-printer-review.png)
- Seventeen of the 31 Sales return, exchange and credit states now pass visual and functional review. The authenticated browser checked original-piece selection, condition, QC hold, staged settlements, immediate UPI, deferred refunds and credit for the invoiced customer. Confirming an eligible serialized return now opens its source document. The credit paper shows its verified SC number and Done returns to the invoice with the customer-account link. [Physical-piece selection](actual/2959-29539-original-piece-auth.png) · [Refund review](actual/2959-30040-original-piece-auth.png) · [Credit paper](actual/2959-30841-original-piece-auth.png)
- The existing quantity-based return suite passed all 20 form and sheet states and eight settlement states. The invoice-source suite passed all 20 captures with zero writes. Both ran sequentially. Root TypeScript, Sales V2, design fidelity and operational security also passed. [Regression results](functional-results.json)
- Two separate paid sales provided four serialized items. Confirmation created one return per original piece. The evidence includes an actual ₹1,050 UPI refund, a ₹1,050 customer credit and two later payouts whose immutable receipts retain their respective remaining balances. A separate signed-in run rechecked the customer-account path with two physical items and a ₹500 alteration service. [Return and account results](functional-results.json)

- All 16 Sales home, catalogue and Draft Sales variants pass visual review. Both Sales Orders lists were checked against their native frames with authenticated and fixture data. The open and filtered lists preserve the original order links. Related Sales views remain reachable from the filter. [Open orders](actual/2956-27156-open-list-auth.png) · [Needs production](actual/2956-27244-open-list-auth.png) · [Draft rename](actual/2960-33367-sell-live.png)
- TypeScript, Sales V2, design fidelity and operational security checks passed. The sequential cross-module redesign browser suite passed four viewport widths and a keyboard-height layout, including draft restoration, stock-location filters, cancellation and cart retention. Two earlier attempts to run browser-local fixtures against the server-backed catalogue stopped at missing fixture data. The final runs used each suite’s intended data source. [Regression scopes](functional-results.json)

- The three Production homes now have settled, signed-in renders. The Jobs scan icon loaded, both real plans appeared in Orders, and the partial transfer row showed one of two pieces received before reopening the same source. [Jobs](actual/2940-22547-settled-home-auth.png) · [Orders](actual/2940-22624-settled-home-auth.png) · [Transfers](actual/2940-22698-settled-home-auth.png)
- All 36 More Settings variants pass the visual review. Fourteen naming screens were re-rendered after correcting the group spacing, separators, ambiguous search rows and version editor. Advanced configuration remains accessible from the part control. The suite exercised an extra naming part and custom separator, and checked immutable codes after a lost-response retry. [Figma editor](reference/2965-38928.png) · [Authenticated editor](actual/2965-38928-rules-auth.png) · [Alias search](actual/2965-39020-rules-auth.png)
- Employee details, the updated phone and populated history use the approved record layout. The new employee confirmation now shows the four saved facts. Work history was verified after reopening the employee. Two abbreviated employee references remain open. [Saved employee](actual/2965-34745-saved-employee-auth.png) History has both an authenticated empty workspace and an independently rendered populated fixture with its original linked purchase and posting actor. [Employee details](actual/2965-34693-people-auth.png) · [Populated work history](actual/2965-34706-work-history-fixture.png) · [Authenticated empty history](actual/2965-34706-work-history-empty-auth.png)
- All seven Production amendment views passed visual and connected functional verification. Both response actions are available. A contradictory action prompts for the matching choice and writes nothing. The browser verified acceptance, refusal, double-click protection, lost-response recovery, unchanged stock and the original job. [Worker response](actual/2941-25366-traceable-connected.png) · [Unissued editor](actual/2941-25545-amendment-connected.png)
- Ten transfer variants now pass visual review. The authenticated browser covered 20 states. An independent native PostgreSQL run checked the original serials, unchanged cost, split receipts and recovery of the original dispatch after a lost response. A separate fixture run verified measured quantities and recovery UI. Draft item hierarchy, quantity validation, the material record dock and the completed-register spacing still differ. [Partial receipt design](reference/2941-24562.png) · [Authenticated partial receipt](actual/2941-24562-record-auth.png) · [Authenticated discrepancy](actual/2941-24683-record-auth.png)
- More home now shows the connected provider status on the same row as its name. The final focused suite checked both home states, provider details, the zero/three/four-connection variants, permissions and retry. The full More browser suite previously passed with 162 captures at six widths. [Expanded design](reference/2965-33292.png) · [Expanded TallyPrime row](actual/2965-33292-home-fixture.png)
- All eight Purchase camera states pass visual review. A signed-in virtual-camera run verified a failed save, retry, reload, reading details, private source retention and manual continuation. Physical camera and torch behavior remain unverified. The previously verified Purchase invoice share dialog passed with real local PDFs. Delivery to a physical share destination remains open. [Camera design](reference/2873-90452.png) · [Reading state](actual/2873-90452-camera-auth.png) · [File handoff](actual/2873-92213-saved-auth.png)
- The customer account links the original sale and return under the payable balance. The browser verified the ₹1,050 payable against the source documents and opened the full ledger. [Authenticated account](actual/2965-34571-corrected-auth.png)
- At the earlier checkpoint, four worker-payment states lacked a render. Five approved-payment captures are now linked above. Separate advance allocation remains open. Bridge provider delivery, physical printing and device sharing retain their separate release dependencies. [Functional test ledger](functional-results.json)

The feature checkout used its own dependencies, browser binaries and local databases. A previous More run stopped when the Next development compiler restarted at its heap threshold. Prebuilt authenticated runs completed successfully. The authenticated server and subsequent transfer server were stopped after their browser suites ended. The local databases and test evidence were preserved.

## Earlier verification history


The local acceptance branch continues the work at `04d7d276` on `feature/v3-design-system`. The register covers the 595 approved states on the canonical page. Every state has its own native reference. The full-screen app, fixture renderer and desktop adapter runs have different evidence scopes. The registry identifies the source of each capture.

[State registry and screenshots](README.md) · [Detailed functional results](functional-results.json) · [Figma source](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2873-56179)

## Reproducing the local environment

The worktree has its own installed dependencies, browser binaries and Next build directories. The Supabase project is `threadflo-v3-parity-1128`. Its API and database listen on `127.0.0.1:55721` and `127.0.0.1:55722`. The authenticated development app used `127.0.0.1:3218`. The production build for the signed-in browser reruns uses `127.0.0.1:3224` and uses the same local development Supabase environment. Browser tests that intercept API responses used local development servers on ports 3192 and 3219. Each project has its own data. Credentials and session storage belong in the ignored local workspace.

The active local settings come from the committed `supabase/config.toml` and migrations. A second worktree needs a distinct project name, free ports, and a separate install. For this checkout, prepare the ignored copy before starting the local Supabase CLI. This snippet refuses to overwrite an existing local configuration.

```sh
npm ci
export PLAYWRIGHT_BROWSERS_PATH=.threadflo-local/v3-browsers
npx playwright install chromium
mkdir -p .threadflo-local/v3-supabase/supabase .threadflo-local/v3-auth
chmod 700 .threadflo-local/v3-auth
python3 - <<'LOCAL'
from pathlib import Path
from shutil import copytree
import re

source = Path("supabase")
target = Path(".threadflo-local/v3-supabase/supabase")
config = (source / "config.toml").read_text()
config = re.sub(r'^project_id = ".*?"', 'project_id = "threadflo-v3-parity-1128"', config, count=1, flags=re.M)
config = config.replace("5542", "5572").replace("127.0.0.1:3195", "127.0.0.1:3218")
with (target / "config.toml").open("x") as file:
    file.write(config)
copytree(source / "migrations", target / "migrations")
LOCAL
```

The CLI starts Auth, PostgREST, Storage, Kong and PostgreSQL using the copied configuration. In this run the local Docker network bound the gateway and database to loopback. Verify the Docker host bindings after startup before seeding. The two servers and the test scripts use the addresses above.

The repository's real-auth provisioning script creates two fictional businesses and a branch-limited Sales account. Its `rls` and `ui` stages exercise GoTrue sessions, PostgREST visibility, anonymous reads and member navigation. Run the following from this worktree once its isolated Supabase project has started. A fresh worktree needs its own dependency install and browser installation. Obtain the status file with `supabase status -o json --workdir .threadflo-local/v3-supabase` and store it at the shown path with mode 0600. Run provision once on an empty test project.

```sh
export REALAUTH_BASE=http://127.0.0.1:3218
export REALAUTH_OUT=.threadflo-local/v3-results
export REALAUTH_SECRETS=.threadflo-local/v3-auth
export PLAYWRIGHT_BROWSERS_PATH=.threadflo-local/v3-browsers
node scripts/integration/real-auth-acceptance.cjs .threadflo-local/v3-auth/status.json provision
node scripts/integration/real-auth-server.mjs 3218 .threadflo-local/v3-auth/status.json
```

In a second shell with the same environment, run the role checks and capture the Production fixtures. The fixture script verifies the project origin and fixture tenant, then issues two jobs through the normal application API.

```sh
node scripts/integration/real-auth-acceptance.cjs .threadflo-local/v3-auth/status.json rls
node scripts/integration/real-auth-acceptance.cjs .threadflo-local/v3-auth/status.json ui
node scripts/integration/v3-production-fixtures.cjs .threadflo-local/v3-auth/status.json .threadflo-local/v3-auth/threadflo-realauth-identities.json
node scripts/v3-authenticated-parity.cjs http://127.0.0.1:3218 .threadflo-local/v3-auth/threadflo-realauth-identities.json .threadflo-local/v3-results/captures
node scripts/verify-v3-parity.mjs
```

The authenticated Purchase register test also uses the ordinary owner login and reads eight real worklist/selector states plus the More register and source detail. Run `node --import tsx scripts/purchase-register-authenticated-e2e.ts .threadflo-local/v3-results/purchase-register` after provisioning a populated fictional Purchase tenant. The separate original-viewer regression obtained a real GoTrue session for that owner and verified that the private image decoded after the canonical snapshot arrived.

For the original Purchase acceptance scripts, set `PURCHASE_LOCAL_TARGET=v3` and point `SUPABASE_LOCAL_CLI` to the installed Supabase CLI JavaScript entry point. The test guard verifies the origins, database name and ports. Purchase data lives in a separate fictional business on the same loopback stack.

## Reading the evidence

- The native exports contain device status bars where Figma illustrates them. Browser images show the actual web viewport. The captured comparison preserves this distinction, responsive overflow, record text and waiting or recovery states.
- Authentication alone does not establish that the seeded records match a design example. A populated fixture image can appear alongside an authenticated empty register. The individual state remains open if the required data or interaction has not been demonstrated.
- The More Item Master extraction test uses the repository's original 486 × 586 kurta photograph and its stored analysis. It checks the measured green and brown swatches and verifies the exact source boxes for motif and border. The approved frame illustrates a printed dupatta.
- The 20-piece Purchase run verified 16 physical pieces on the initial receipt, four on the later receipt, a single accounting posting, exact replay, two returned pieces and the corresponding credit. Original source bytes were checked against the uploaded private files.
- The Sales invoice register retains the Outstanding filter, search, paging, source navigation and recovery. Healthy states have a single results heading. Both catalogue feedback buttons remain available.
- Historical assertion suites can refer to superseded frames or components. Their failures are included in the functional results. A passing suite that uses fixture records establishes only the behaviors it actually exercises.

The Sales worklist and checkout suite reached all 62 catalogue and checkout states it tracks. It verified the current full-screen price, bill and payment editors, short-screen actions, decimal editing, cancellation and explicit application. The reservation suite exercised exact and alternate pieces, paginated inventory, partial lots and lost responses across 16 captures. Both use fixture HTTP. The connected Sales and Production API run exercised two orders through a production plan, issue and two receipts in a separate PostgreSQL fixture. The browser then issued both sales invoices, recorded ₹5,250 in payments and confirmed both handovers. The test checked the five serials and their stock movements in PostgreSQL. The 22 captures include the updated invoice review. Its workspace identity and catalogue bootstrap use fixture adapters.

## Item Master, stock conflicts and Production amendments

The authenticated catalogue suite created a fresh fictional business, stored the four approved example garment photos privately, created the Sage design and two variants, then read their persisted prices and zero available stock. The test followed fourteen screens, including the design directory before and after each change. Searching for an exact child SKU returned its parent design. The More inventory view still uses its stock-level directory. The design-directory migration was exercised on the isolated Supabase project and in a fresh full migration chain.

The extraction test compared the private original to the SHA-256 in the archived kurta decomposition, restored those existing measurements through the local worker queue and read the resulting preview as the signed-in owner. The UI showed the three measured colour values and the original motif and border crop coordinates. A second test photo carried a 90-degree EXIF rotation. Its upright view had the expected width and height, and its acquired bytes remained identical. This run verified storage, authorization, preview and rendering. It reused the archived measurements.

```sh
export PLAYWRIGHT_BROWSERS_PATH=.threadflo-local/v3-browsers
node scripts/integration/v3-item-directory.cjs .threadflo-local/v3-auth/status.json .threadflo-local/catalogue-evidence
node scripts/integration/v3-item-extraction.cjs .threadflo-local/v3-auth/status.json .threadflo-local/v3-auth/threadflo-realauth-identities.json .threadflo-local/extraction-evidence
```

The reservation-conflict browser test rechecked the exact pieces, opened replacement search and retained the two eligible pieces. It also exercised a saved invoice with an owned hold outside its original stock page, replacement review, and a denied retry after an uncertain confirmation. It verified that checking status performs a read and that a reviewed retry submits the original operation.

The Production amendment suite ran against a new database on the worktree-owned PostgreSQL server at port 55498. It applied 193 repository migrations, used the repository's `production-connected-seed.ts` fixture and exercised the local Production API at port 3220. The eight-screen browser journey exercised the standalone unissued-item editor and piece selector, including cancel, selection and deselection. It checked the saved metadata, lost-response recovery and explicit worker acceptance. Seven states have paired V3 frame exports and connected browser captures. Connected tests also checked refusal, return to the boutique, reissue, and a second return and reissue of the same permanent barcode. Set `THREADFLO_AMENDMENT_BASE` to the loopback application and `THREADFLO_AMENDMENT_QA_OUT` to a dedicated output directory when running those suites. The connected browser uses a fictional workspace bootstrap.

## Supplier setup and Sales source navigation

The supplier suite opens a new fictional business through local GoTrue and creates three example suppliers using the application API. Its signed-in owner then creates Riya Fabrics in the browser, edits GST registration, reloads the saved record, and opens the existing supplier from duplicate review. The 18 captures cover the actual database-backed states. The local directory assigns its own supplier codes and sorts them by name. The complete More browser suite also ran its 162-state fixture journey after these changes.

```sh
node scripts/integration/v3-supplier-states.cjs .threadflo-local/v3-auth/status.json .threadflo-local/supplier-evidence
```

The Sales regression opened both source invoices and their three linked advance events. It followed the current advance history, verified the zero unapplied balance, returned to the original progress screen and exercised invoice history pagination and recovery. The customer-property run followed the service invoice to explicit handover and checked the saved custody transition. The planning run entered through the Sales Order source and exercised per-line allocations, retained drafts and same-operation retry after a role change.

## Purchase pickers and invoice collections

The Purchase lifecycle passed on the built app with real Auth, Postgres and private Storage. The owner selected a saved supplier, created an explicitly unregistered supplier, retried the original operation, posted the invoice, received the remaining pieces and returned stock. The suite verified the original files, stock quantities, liability, and denials for unauthorized roles. The consolidated browser suite also checked that matching a scanned article updates its original line and retains its rate, quantity and receipt allocations. Unspecified supplier registration remains distinct from an explicit declaration.

The Sales collection browser signed in as a new fictional owner and issued a ₹32,000 invoice with ₹12,000 already received. It reviewed ₹8,000 cash, returned to the editor without writing, then confirmed a single receipt. A later ₹12,000 bank receipt settled the invoice. Postgres confirmed both business dates, the original sale value and the issued stock. Running after midnight in India exposed a disagreement between the collection screen and the legacy SQL calendar. The local migration aligns payment validation with the existing India business-day rule. A future-dated owner collection and a backdated staff collection were both rejected without a new event.

A separate connected PostgreSQL/browser run covered a split ₹600 collection and final ₹250 bank payment on a ₹1,050 invoice with ₹200 already received. It verified the immutable receipt, PDF access and exact replay. HTTP fixture runs also exercised cancellation, uncertain outcomes and account-origin navigation. The seven authenticated captures show cash entry and review, the first receipt, the bank entry and review, the final receipt and an overpayment stopped before review. The receipt exposes its saved amount, original invoice, payment method and remaining balance, with Share and Done actions. The linked read-only record retains history, PDF and Bridge printing. The registry records the remaining typography, spacing and representative-data differences per screen.

```sh
V3_AUTHENTICATED_BASE=http://127.0.0.1:3224 node scripts/integration/v3-invoice-payment-reviews.cjs .threadflo-local/v3-auth/status.json .threadflo-local/collection-evidence
```

## Purchase scanner and location master

The Purchase browser read a fictional invoice through a Chromium virtual camera. A failed local page write left the scan count at zero. Retry saved exactly one page, reload restored it, and removing it restored the empty scanner. The photo and PDF actions opened the corresponding file choosers. The authenticated upload suite also checked that the original private bytes survived interruption. Physical camera optics, torch hardware and device scanning performance still require device evidence.

The signed-in Godown test created Overflow Godown, verified zero available stock and reopened its saved note. It opened Main Godown and its original purchase movement, edited the location note, and reloaded the directory and the detail link. The same location IDs, stock quantity and movement count survived the edit. Seven browser captures are paired with their native frames. The example Main Godown has three sources in Figma. The test uses one real seeded purchase movement.

```sh
node scripts/integration/v3-godown-master.cjs .threadflo-local/v3-auth/status.json .threadflo-local/godown-evidence
```

## Production transfers

The authenticated owner moved two original barcodes from Main Godown to Showroom, then dispatched two different pieces and verified both on receipt. The immediate review showed 6 → 4 at the source and 0 → 2 at the destination. Opening the review and returning to edit left both stock and the transfer register untouched. The fabric run dispatched 8 of 40 metres. The database confirmed 32 metres at Main Godown and 8 in transit. Eleven screenshots cover entry, review, confirmation and barcode receipt. Each is linked to its native frame in the registry.

An independent browser exercised the same transfer API against a new local PostgreSQL database after applying 195 repository migrations. It checked partial and final arrival, discrepancy, same-operation replay, custody, costs, and actor attribution. Browser-only fixture coverage exercised the denied retry and absent-operation cases. The receipt scanner tests used the manual barcode entry path.

```sh
node scripts/integration/v3-transfer-states.cjs .threadflo-local/v3-auth/status.json .threadflo-local/transfer-evidence
```

## Bridge and external capabilities

PR #44 depends on the combined operational baseline from PR #43. Its two Bridge-specific commits were applied on the feature branch after dependency and migration inspection. Its 51 desktop states and More companion state are represented in the registry. Printer, scanner, credential and ERP states exercised through local adapters retain that provenance.

Selected-piece reprinting and historical date-range import are still unsupported in the reviewed backend. Batch and remaining-label reprints and a snapshot-date import are available. Native Windows peripherals and live provider credentials remain unverified. The individual Bridge review identifies each limitation.

[PR #44 review and capability matrix](../../../bridge/PHASE_1_2_REVIEW.md)

## Purchase return review and generated documents

A signed-in owner returned one piece, two pieces from one location, two pieces from two locations and three pieces across two articles. For the three-piece return the browser extracted both article names, the saved reason, the original return identity and ₹1,438.50 from the actual PDF. PostgreSQL confirmed that stock fell by three and that replaying the acknowledged request left the result unchanged. The original purchase invoice retained its value. The single-location two-piece return retained its ₹1,050 credit.

The fixture browser exercised item notes and cancellation, custom reasons, two-location validation, recovery after a lost acknowledgement, linking a supplier credit note, and handing the previewed file to a simulated share destination. It compared the file bytes. A separate PDF test generated a 40-item return and checked the last article, tax values, repeated table headings and page numbers across page breaks. The Item Master regression opened real saved swatches, motif and border crops from the signed-in owner's exact private image.

The return contract currently saves original variant and source-location quantities. Its scanner resolves an eligible article. The approved explicit barcode picker requires persistent individual piece IDs and remains blocked. Native OS share completion still requires device evidence.

```sh
./node_modules/.bin/tsx scripts/purchase-return-pdf-tests.ts
```

## Historical Purchase invoices and people records

The signed-in Purchase test opened the archived invoice from its own More register entry after saving two separate returns. PDF text extraction confirmed both original articles and the original ₹9,240 invoice total. The three-piece return preserved its ₹1,438.50 credit. The invoice share action checked the owner's document permission and reused the same generated file as the preview. Six export and authorization checks passed independently. The actual return form, saved note, and share-sheet captures are linked to their individual frame entries.

The authenticated customer suite created a retail customer, reopened the original matching customer from duplicate review, and saved a note on the existing contact. It also verified the wholesale billing state and the filtered directory after Back. A separate signed-in collection journey opened that customer's transactions and followed the original invoice ID. The example in Figma includes a sales return. This local transaction list contains the actual collections for the test invoice.

The employee suite opened the three seeded employee records and the correct employee's work history. It changed Ananya Rao's phone and created Arjun Shah in Main Store. A database read verified the persisted phone, four operational employee records, and one app user. Ananya's work history was empty in that local business. The representative design includes three linked records.

```sh
export V3_AUTHENTICATED_BASE=http://127.0.0.1:3224
export PLAYWRIGHT_BROWSERS_PATH=.threadflo-local/v3-browsers
node scripts/integration/v3-customer-master.cjs .threadflo-local/v3-auth/status.json .threadflo-local/v3-results/customers
node scripts/integration/v3-employee-master.cjs .threadflo-local/v3-auth/status.json .threadflo-local/v3-results/employees
```

## Sales order advances and Production receipts

A signed-in owner opened the original ₹3,000 UPI payment from its order, inspected its receipt and entered both refund and transfer. Cancelling each left the same ledger snapshot and zero new financial events. The fixture browser independently checked two separate invoice allocations, their source links, pagination, overlapping pages, empty results and error recovery.

Two other signed-in owners issued materials from one and two Production Orders. Each slip retained the original item quantities and plan instructions. The downloaded private image matched the uploaded original byte for byte. The issued PDF and the image could be shared separately or together. One owner returned one of two pieces. PostgreSQL showed five available and one still held by the worker. The other owner returned both materials, closed the job and restored both original stock totals. Their screenshots use real local issue references.

The joined Sales and Production browser journey created two sales orders and one shared production plan. Five metres went into worker custody. Partial and final receipts assigned five distinct finished identities to their original sales orders. When the browser lost the final response, retrying returned the same receipt. The database and saved records were checked after recovery. This run used native PostgreSQL with a fixture workspace identity. Signed-in Supabase tests and fixture-browser captures are identified separately on each registry row.

## Sales order and draft registers

The order register uses the customer as the row title and combines its original order number with quantities and work status. Filtering the fixture to Needs production returned the original order with ten needed, six planned and four unplanned. Clearing the filter restored the list.

A signed-in owner created two parked visits through the local Sales API. The register showed both drafts, their amounts and separate resume and rename actions. After renaming Meera’s draft, entering its new label in the scanner’s manual field returned one result. Resuming it opened the original visit ID. The order register independently opened the original saved Sales Order. Protected account data, stock ownership and payment posting continue to use the existing permission checks.

## Follow-up from 0bd23973

All 22 previously failing states received new application screenshots and review against their individual native Figma frames. The revised layouts cover incremental production receipts, production plans and confirmations, purchase intake and return validation, and Sales customer and invoice review. Each remains PARTIAL while its listed visual or functional differences are open. The per-state registry retains the previous screenshot evidence and its hashes.

Ten previously blocked states now have rendered evidence. Examples include the M 8 / L 4 size assignment, a six-piece production receipt split across two locations, and a signed-in invoice record before collection, after a partial collection and after full settlement. Of 595 states, 493 are PARTIAL and 102 are BLOCKED at this checkpoint. No state has an exact-parity sign-off.

The current pass exercised the Purchase, production plan, incremental receipt and Sales checkout fixture-browser suites sequentially. Independent local Supabase sessions verified the original private purchase image after reload, full purchase intake and correction, single and linked job issues, retail and wholesale invoice review, full credit, and collection of ₹8,000 and ₹12,000 against the same invoice. Stock and receipt assertions were checked against the local backend. HTTP fixture evidence is identified separately on individual rows. Older suite results in the ledger describe their original runs.

The isolated development server logged a Next.js memory-threshold restart during route compilation. Subsequent authenticated tests used a single-worker prebuilt server with a 2 GiB Node heap setting. Test servers were stopped between runs. The local test databases and previous evidence were retained.

## Connected Production records and Item Master follow-up

The five-stage Sales-to-Production editing test passed on a fresh database with 195 repository migrations. Both the direct Sales Order entry and the Production entry now open plan records with the real PRD identity. The test checked keyboard editing, refusal of excess demand, corrections and the return to the originating Sales Order. A separate connected run followed two orders through one Job Issue, partial and final receipt, and retry after a lost reply.

All 71 Production states now have rendered evidence. The previously missing states were the multi-order picker, an active issued Production Order, and a receipt of pieces affected by a declined change. The first two used an authenticated local owner. The third used a locally persisted refusal and the original barcode in a PostgreSQL fixture. Reviewing the selected return left stock and money unchanged. The subsequent receipt and reissue checks verified the same permanent identity and cost. The material-only and declined-change examples differ from the native illustrations in their actual quantities.

The authenticated Item Master journey covered 17 states. Private garment photos decoded successfully, and the single-variant designs displayed saved selling prices, available stock and tax-review status. The cotton design listed Navy M, L and XL in size order at four, four and zero pieces. The two established designs have different movement histories from the native examples.

The nine affected fixture suites passed individually. These cover issue composition, plan records, demand and linked planning, invoice navigation, incremental receiving, production orders, the Sales worklist and consolidated Purchase. Signed-in Purchase ingestion, private source recovery, job issue and the chronological invoice collection history also passed. All browser suites in this pass ran sequentially. The registry contains 626 rendered captures covering 499 states; 96 states still lack exact-state evidence.

### Sales-linked receipt and sequential regressions

The review and receipt for a completed Sales-linked job now project the signed, per-piece review and the original plan snapshots. A fresh local PostgreSQL fixture followed two Sales Orders through one shared plan and one Job Issue. The partial receipt recorded one piece. The final review showed four distinct barcodes and zero outstanding materials. After a lost acknowledgement, the recovered receipt showed those same four barcodes, verified against stock, and both original Sales Order links. The saved single-order plan, final review and recorded receipt have separate mobile captures. Their references and quantities differ from the Figma examples.

All 78 selected domain and regression commands passed sequentially, including the design-fidelity suite on rerun. Its initial audit found 20 action appearance declarations outside the shared stylesheet. These rules now live with the existing shared actions. The functional ledger identifies each rerun. Hardware delivery and external ERP acknowledgement require separate evidence.

### More accounting connections and invoice delivery

Seven More accounting frames now have signed-in local screenshots from a single sequential invoice journey. A fresh owner opened the disconnected state, then a locally paired fictional Windows device supplied the connected and offline cases. An actual Sales confirmation created one invoice outbox entry for the selected entity and company. The owner opened its queued status through Invoice actions, refreshed it, and returned from the acknowledged state to the original invoice. Two locally staged transport jobs supplied the checking and acknowledged cases. The read-only screens added no jobs. Actual external Tally transport remains unverified.

Each state was compared to its native frame, including company and device rows, offline recovery, status captions, navigation and footer actions. The application retains the recorded invoice reference and access to connection options. Registry counts include each new image once.

### Checkout, Item Master and worker records

The isolated owner reviewed three saved carts through checkout. The retail cart totaled ₹2,100. Both wholesale carts totaled ₹32,000 after a ₹600 discount, with ₹12,000 received in the split-payment case and ₹0 in the credit case. The customer chooser distinguished two records with the same name by phone. The Item Master suite opened the live classification record, saved an evidence-backed request for review and read its status back.

The worker suite completed an actual two-plan material issue before opening Ramesh’s contact through More. His record showed one completed job. Separate signed-in fixtures verified both no-work states, a worker search and the registered supplier’s tax disclosure. The updated register contains 515 PARTIAL and 80 BLOCKED states, with 642 rendered images. Each updated row identifies the remaining visual differences.

### Purchase article photos, physical receipt and original invoice

Fifteen signed-in Purchase screens were compared with their native frames. The app kept the article photo attached to its original draft and restored the receiving editor after a retake. The three-article invoice displayed ₹14,280 in all three cases, including a 28-of-30 receipt and delivery across two godowns. The partial receipt preserved the original eight M and four L on the invoice. Posting the separate ₹6,300 manual invoice produced 12 stock pieces, and its printable document reopened through the saved record.

The 20-piece and full Purchase regressions passed against the isolated backend. The 20-piece run posted 16 pieces first and four later, preserving the original ₹9,240 liability and original barcodes. The consolidated Purchase, retail Purchase and Item Master browser scripts also passed sequentially. The historical retail browser aggregate still fails on its pre-redesign Sales inventory selector. The ledger records that failure separately.

This checkpoint has 529 PARTIAL and 66 BLOCKED states with 656 rendered captures. Device-camera capture, physical flash and native system sharing still require device evidence.

### Interrupted checkout and linked retail invoice actions

A signed-in retail checkout issued two cotton kurtas for ₹2,100. The browser lost the acknowledgement after the local server committed it. Checking the invoice recovered the original event. The database showed one original confirmation, ₹2,100 paid and zero remaining pieces in the original stock lot. Opening the saved invoice from More exposed its original item, UPI receipt and source-linked return and exchange actions.

The separate fixture suite covered 25 recovery and register captures, including a newer remote draft, unavailable lookup, denied retry and a successful original-id retry. The authenticated and fixture suites ran separately. The registry now contains 531 PARTIAL and 64 BLOCKED states and 658 rendered images.

### Original split receipt and linked wholesale account

A genuine 40-piece checkout posted ₹32,000 on the local backend. The original receipt contained ₹10,000 UPI and ₹2,000 bank. Comparison with the Figma account exposed a row that showed only one payment leg. The account now reads the full ₹12,000 receipt amount and lists the original invoice first. The receipt shows each method, the issuing operator and the original ₹20,000 outstanding. Opening Share, returning to the account and opening payment entry left the original receipt unchanged.

The registry contains 533 PARTIAL and 62 BLOCKED states and 660 rendered images. The account and receipt each retain a comparison with the native frame, the authenticated route and the screenshot hash.

### Sales catalogue filters

The authenticated catalogue rendered the retained Filters and Category components. Selecting Kurtas and pressing Show items in the category sheet reduced three categories to one matching design. Clearing the selection restored the original products. The registry compares the complete mobile screenshots to the two standalone component references and documents the differences. It contains 535 PARTIAL and 60 BLOCKED states with 662 rendered images.

### Purchase validation, staged charges and three-article document

The ₹9,240 draft identified Cotton kurta as the article missing its HSN. Review stayed disabled until the item was corrected. In the charge sheet, cancelling ₹200 freight kept the original value, saving ₹50 persisted on reopening, and restoring zero retained the intended invoice total. Existing fixed-amount discounts, per-charge GST and invoice tax evidence remain accessible.

The signed-in owner issued a separate ₹14,280 purchase and reopened the original three-article document. The database recorded exactly 30 pieces for that purchase. Both full-stack Purchase regressions passed again, followed by the design-fidelity and purchase-source suites. The registry has 539 PARTIAL states, 56 BLOCKED states and 666 rendered images.

### Serialized Sales return

The owner selected a sold barcode on the original ₹2,100 invoice. One ₹1,050 payable was recorded for the selected piece. Search, two-piece selection, cancellation, and the original source linked after confirmation were checked. The six related browser regressions passed individually. The historical return-source test now reads the unscaled native side of its checked-in Figma comparison instead of a machine-specific temporary directory. The registry contains 540 PARTIAL and 55 BLOCKED states with 667 rendered images.

### Issued Sales return documents

Two physical pieces on one invoice generated separate original return documents. The app showed the saleable and QC-held dispositions against their original barcodes. Recording a ₹1,050 UPI payment changed only its linked payable. The signed-in browser opened each numbered document from the invoice, and the downloaded PDF retained the original return reference. A request for the document under a different invoice was rejected. The Sales aftercare, receipt-generation and four-page Poppler regressions passed. The registry contains 543 PARTIAL and 52 BLOCKED states with 670 rendered images.

### Closed garment custody

The authenticated workflow exposed loss of the reviewed service tax classification ID before the database rechecked it. The corrected request carries only the verified classification ID for a service line. Meera Shah’s customer-owned blouse passed through intake, issue to worker, receipt, a ₹1,200 paid service invoice and a separate final handover. The owner opened the original invoice and worker custody history from the new summary. All 28 custody browser states passed, including uncertain handover reconciliation and partial-payment history. The registry contains 544 PARTIAL and 51 BLOCKED states with 671 rendered images.

### Supplier forms and GST selection

Compared nine refreshed captures against their native frames. After excluding the Figma-only 32 px device bar, 1.61% of pixels in the base form region (y 76–500) differed by more than 24 in an RGB channel. The figure for the GST sheet region (y 438–844) was 3.50%. Individual entries retain the visual differences and additional verification or duplicate handling. All 22 authenticated supplier states and the More domain suite passed.

### More mixed invoice and physical return

Inspected nine native frames against signed-in application captures. The ₹2,600 UPI invoice retained both original stock pieces and the separate alteration charge. One selected barcode was received into Main Godown. Its ₹1,050 payable showed due before a separate recorded payment and paid afterward. The approved UI’s normal actions use the existing authorized commands and original documents. Older Sales options and uncertain-result recovery remain accessible.

### Shared checkout review spacing

Production task styling had introduced a 16 px top margin and 12 px bottom margin at each checkout heading. Native headings have no external margin. After correction the signed-in browser placed Items, Totals and Payment at y=93, 251 and 409. Reviewed all five checkout captures, including the masked new customer form. The registry has 553 PARTIAL states, 42 BLOCKED states and 680 rendered images.

### Refund receipts from the original More return

The signed-in browser reviewed and recorded one payment against the selected original return. The three captures include the amount and method, final review and issued receipt. The API returned an actual PDF. Reopening the first of two payments preserved its original remaining balance. The later receipt showed zero. A request for the same payment against a different return did not expose a receipt.

### Authenticated Production material reviews

One-plan and two-plan jobs were opened from the operational job route. Each capture comes from its original issued material. The signed-in partial example does not establish the separate serialized declined-worker scenario.

The second job retained both plan identities and opened the material-only review without creating finished goods.

### Material-only receive review

Compared all six review captures with their native frames after the shared action-bar change. The material-only review 2940:23904 matches the native material quantities, row labels, divider placement, caption and footer. The title and section heading bounding boxes also matched after excluding the preview device chrome. Separately confirmed the same review on a signed-in mixed-unit job. Other reviews retain the recorded item names and the expandable output barcode controls.

### Customer account after refund

The signed-in More flow now uses the original return, receipt and paid invoice to show the three native balances. The full ledger remains available. Split payments and incomplete history keep their existing presentation. Verified the source links and the original customer code, and compared the final screenshot with frame 2967:39626.

### Worker payments and Purchase piece selection

The native worker payment, review, receipt and account frames require a ₹500 advance allocated to ₹1,200 of approved charges. The existing job payment command records an authorized payment and its method against the approved job balance. It has no separate advance application. The final native frame also excludes ₹900 pending approval. All four remain blocked. The five Purchase barcode selection frames also remain blocked. Their batch command accepts product, original location, quantity and credit, without per-piece inventory identity.

### Service price corrections on the mixed More invoice

The first signed-in attempt exposed that checkout kept the original tax-profile identities while the correction calculator expected full historical classifications. The correction read now restores the exact same-group, dated, append-only versions from the issued invoice. The existing calculator still checks the original tax snapshot before allowing a reduction. No original invoice or classification was rewritten. The test issued a new service classification after billing and confirmed that the original version still governed the adjustment.

Compared the More correction, review, ADJ document and reopened invoice separately against the four approved frames. The screenshots show an actual ₹50 credit, its original service line and linked history. The eligibility check and alternative settlement controls remain available. Real PDF generation and unknown-document rejection passed.

### Finished Production receipts across two locations

Compared ten incremental fixture screens with their native references and added seven independently authenticated captures. The signed-in owner reviewed full and partial quantities, then recorded ten finished pieces at two destinations. Database verification confirmed every barcode, quantity and location and the completed job. The editor and recorded document still have the visual differences itemized in the registry.

The separate retail and wholesale service-price correction browser regression also passed, including 34 state captures, eligibility and recovery cases, and narrow-screen checks.

### Recorded Production receipts

Compared the full, partial and split receipt documents with native frames 2940:24161, 2940:24225 and 2941:26816. The finished-piece status and source totals now use the retained command. The original Job Issue, each plan, individual materials and permanent output identities remain available for inspection. Mixed units and work in progress retain their original units and detailed presentation. In the authenticated split receipt all ten displayed barcode values matched the stored stock identities.

### Sourced Sales orders and received article identity

Compared the mixed editor, waiting order, received-piece chooser, confirmation and matched order against their five native frames. The genuine Purchase writer gave the two garments supplier-specific business codes. The source chooser and the fulfilled order now show those codes, and the chooser continues to accept the original SKU and barcode.

A signed-in run exposed a Sales reference upload that was being validated as a Purchase voucher photo. A dedicated Sales capture target now retains the original asset, order, line, branch, uploader and quota checks. The local run confirmed the unchanged original image, a rejected different-line read, one persisted source match, two unchanged stock pieces and the original ₹3,000 advance. Purchase photo validation and existing stored references retain their original pathways.

### Mixed made-to-order Sales Orders and Production planning

Compared the made-to-order editor, saved order and original single-line Production plan with the approved native frames. The signed-in workflow checked the original customer photo, saved and recovered the plan draft, and created exactly one allocation for the custom garment. Ready-made items had no allocations or stock movement. The matching sourced order passed again, including its equally sized add controls.

The complete Sales v2 functional suite and operational security checks passed. The design audit first found footer styles outside the shared action stylesheet. After consolidating them, the design audit and its downstream planning regressions passed. The 15-capture legacy sourcing browser suite and the six-state demand-planning browser regression also passed separately.

### Purchased Navy L variant

Compared Figma 2965:35438 with the signed-in Item Master screen before and after adjusting the price row and stock card. The local Purchase writer posted four individually barcoded Navy L pieces. The movement opened its original PUR-1042 receipt. All nineteen directory and variant captures completed in the same sequential run.

### Captured Purchase lines and corrections

A locally generated supplier page was uploaded to private storage. A deterministic OCR result entered the app through Apply new reading. The signed-in browser checked the original values, cancelled a rate edit, rejected zero quantity, applied a second rate and HSN and reopened the saved draft. The original amount, missing HSN and page bytes persisted. No stock was issued by a draft correction. The complete 21-state Purchase article regression passed. Live OCR provider accuracy was outside this local fixture.

The original-value screen retains a footer spacing difference. The 390 × 541 editor matched the native frame and all staged interactions. The average absolute RGB channel difference across the central content and actions (x 16–373, y 16–524) was 0.52 on the 0–255 scale. The verdict also includes direct visual and interaction review.

### Retail browser entry point

The historical Sell browser test now follows the current inventory, cart, staff lookup and invoice screens. A scoped lookup denial blocked selection until a successful retry. Attaching the first customer preserved the guest cart and left contact consent off. Selecting a different customer preserved the original shopper’s cart and opened an empty visit. An interrupted finalization was recovered after reload with exactly one issued invoice. The complete retail browser command passed Sell, Purchase and Item Master sequentially.

### Item Master search before and after variant creation

Compared the signed-in Cotton and Sage searches with all four original boards at native scale. Corrected the original Figma search and chevron outlines, the vertical position of Clear search and the empty Sage photo tile. The browser asserted the Manrope sizes and weights of the query, name, code and action, verified the exact result and tested clearing the search. The four frames now pass. The phone operating system owns the 32 px status area.

### Historical production records in More

The signed-in owner followed the receipt from More through its original issue, printable slip and retained PRD-101 snapshot. The old voucher had attributed all ten pieces to the first article. The new receipt shows six Cotton kurtas and four Red dupattas, records both finished products and links the two source plans. The receipt PDF opened and the original photo remained separately selectable. Register navigation produced no new receipt. The More functional, schema and design-fidelity suites passed. The four states have authenticated screenshot evidence. Each retains its specific difference from the sample transaction.

### Purchase return reasons

Both signed-in sheets were compared at native size with the approved Figma components. The four standard actions, custom field, button hierarchy and spacing matched. The browser run also checked blank input, cancellation and the persisted custom reason after confirming the three-piece return. The underlying purchase completed its 20 invoiced, 16 initially received and four later received scenario.

### Add and edit godown

The two editor screenshots use the same business names and notes as the native designs. The shared fields now use regular Manrope values and the reference label spacing. One saved location was created, the existing Main Godown kept its identity and its edited note survived reload. The seven-state signed-in suite confirmed that the stock and movement totals stayed intact.

### Permanent piece scan

Clearing a changed match, cancelling and rejecting duplicates were exercised. One stock ID remained in the reloaded cart and four purchased inventory rows were preserved.

### Revision after material issue

Opened the original issue, returned to the editor, saved the requested sleeve change and verified the initial instructions, stock movements, original slip and receipt count.

### First partial order invoice

Posted three original ready-made pieces for ₹2,730, applied ₹2,000 from a ₹3,000 advance and received ₹730 by UPI. Replaying the original command retained one invoice. Two custom pieces and ₹1,000 in advance remained.

### Sales order browser regressions

Three fixture browser suites passed sequentially. The two worklist screenshots use the current white Figma boards. The issued-work review uses the 81 px contextual header and 128 px action footer, verified both with a signed-in screenshot and with the original Job Issue link and version. The order suite captured 33 states. The linked-invoice suite captured nine including error recovery and pagination. The permanent-piece conflict suite preserved source IDs and rejected stale revisions.

### Linked order planning, Job Receive and both invoices

One custom allocation created one Job Issue. Its receipt created two permanent pieces held for that order line. The second issued invoice consumed those pieces and the last ₹1,000 advance. Replaying confirmation retained exactly two invoices, ₹2,730 and ₹8,000, with physical handover still pending.

### Cancellation after partial delivery and material issue

Confirmed three invoiced pieces remained, the exact two outstanding pieces were cancelled, and the ₹1,000 unapplied advance was preserved. The original active Job Issue, slip, receipt count and stock movement count were unchanged.

### Supplier form and GST selection

Reviewed the create, missing-name, choice sheet and edit frames beside the signed-in application. The native preview reserves 32px at the top for device chrome. Compared screen content below that band and compared the anchored sheet and footer at their rendered viewport positions. Six states match the approved application controls, content and interactions. The registered forms retain an extra verification message. The duplicate check retains its recovery path.

### Sales draft register

Reviewed the native empty, populated, editing and renamed frames beside actual register captures. The signed-in fixture parks both Sales visits through the API and assigns their historical save timestamps inside its own store. Renaming the walk-in advances its actual saved timestamp. This leaves the final order different from the static board.

### Accounting and checkout customer

Reviewed the native Tally directory and status boards, and the Sales customer creation frame. The disconnected Tally state needs no physical Windows session. Connected and delivery states retain their separate local and external transport evidence.

### Purchase invoice file chooser

The approved frame is a 390 × 300 component. The registry includes a browser screenshot of the dialog at that size and its full viewport over the camera. The tests opened both file inputs and returned to the same draft.

### Original purchase-piece selection

Checked all five canonical frames against the authenticated picker. The local purchase writer issued the original permanent barcodes for 24 pieces at Main Godown and six at Showroom. Selection is optional. A saved selection narrows the existing stock transaction to the reviewed IDs. Original invoice, variant, location, custody, open obligation, accounting and replay checks still run. The old quantity workflow remains available for aggregate stock. The board uses shorter example identifiers and a different sort order, so the five frames remain PARTIAL.

The selected-unit migration was tested only on the isolated local stack. It keeps the read RPC service-only. The browser test reloaded the draft, checked a cancelled edit, verified atomic rejection when an ID at the second location was stale, posted the three chosen pieces, and retried the same operation. The two location records contain the actual IDs and ₹1,575 in total.

### Item Master design and variant edits

The 21-state signed-in directory run opened both editors. It verified lost-acknowledgement recovery on the design, kept the issued codes, stock movements, original receipt and private photo profile intact, and saved an eligible price with its variant details in one transaction. Attempts to reprice the four stocked pieces or create a duplicate colour/size did not change their records. The design editor matches the reference below the OS status strip. The variant editor retains the stock-dependent pricing explanation and a read-only item code.

### Business details and default godowns

The 22-state owner run reopened the persisted profiles after save. It covered both godowns, all three GST choices, cancel, and retry after losing a committed save response. A retry did not add a second revision. The published captures were compared with each native board. The picker retains its clear-default option, and the registry identifies the boards with different lower-field visibility or vertical spacing.

### Codes and names

Fourteen states now have authenticated screenshots and individual comparisons. An owner saved version 2 of the finished-goods format. The original product identities and barcodes were preserved, and a repeated acknowledgement kept the rule at version 2. The example lookup returned two retained variant aliases plus one real current design code.

The updated 199-migration chain preserved all 277 populated witness tables on PostgreSQL 17. The operational integration suite and the native stock-authorization regression also passed sequentially in disposable clusters.

## Codes & names version history

Codes & names group revisions and app-wide alias lookup use a saved version history from the local owner’s business. The authenticated test wrote the future slash rule, replayed its original request, reloaded it and verified the existing product and barcode identities. The 14 application captures were compared with their native frames. The two collapsed views match. Earlier format examples, advanced options, the extra current-code candidate and small control-spacing differences account for the other twelve results.

The same render path was also exercised through all 22 authenticated business-settings captures. The capture bytes matched the previous business-settings checkpoint.

The full More browser regression produced 162 captures across six viewport widths. The cross-workflow browser regression and design-fidelity suite passed. The disposable PostgreSQL 17 migration harness applied all 200 migrations.

## Worker creation and existing contacts

Seven worker states now have signed-in application screenshots beside their native references. The worker and supplier forms share their field components, task header and footer. Creating Saira Embroidery showed the masked callable number and workshop work types. Reopening her record from the directory showed the empty-work state. A duplicate submission reopened the same contact and the local database contained one matching record. All seven states remain partial. The contact service supplied no worker code on creation, the phone remains optional, and the work-types sheet, duplicate notice and directory still have documented differences.

The final build also passed the separate 14-state naming and 22-state business-settings suites. Both accepted naming overviews and all 22 business-settings images reproduced byte for byte. The remaining naming renders were visually checked where hashes differed.
