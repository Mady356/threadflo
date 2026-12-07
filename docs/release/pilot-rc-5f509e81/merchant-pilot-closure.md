# Threadflo merchant pilot closure

December 6, 2026 Pacific. **Supervised Palki pilot · NO-GO. Unattended rollout · NO-GO.** Internal synthetic acceptance can continue. Native operations, optional providers, Windows distribution and production routing each need the acceptance and approvals below.

## Candidate and evidence

The verified Mac loopback origin is [http://127.0.0.1:3256/login](http://127.0.0.1:3256/login). The local production build was pinned to the provisional SHA, with release marker `78c7248a-a920-4ea3-87c7-08b7de2a1ba3` and the recovered 123-row database. Authenticated checks loaded workspace, Sales, Purchase, Production and stock data. The original full lot code and lowercase input produced the same result, while an unknown code produced a different result. This is a scope and data-read check using synthetic records. Merchant-journey completion and physical camera decoding remain separate.

| Surface | Status |
| --- | --- |
| Reviewed baseline | `621489132bd0aa7e1841e19a71ccb6779d9ecf2c` passed [exact-candidate CI](https://github.com/Mady356/threadflo/actions/runs/47506081401). |
| Provisional closure branch | `a3b7d6f249271a402531b3e993ac7c55dec30487` on [codex/merchant-pilot-closure](https://github.com/Mady356/threadflo/tree/codex/merchant-pilot-closure), integrating the reviewed scanner revision `dc2ca1f8`, the authenticated Bridge download and a CI fixture date correction. [Exact provisional CI](https://github.com/Mady356/threadflo/actions/runs/47719243999) passed. |
| Scanner | `dc2ca1f8` passed the [approved scanner check](https://github.com/Mady356/threadflo/actions/runs/47626425592). Newer scanner work expanded actual persisted label checks. `a48dcc9e` passed its migration rehearsal but failed an authenticated item destination assertion. Include the latest successful scanner source and evidence only after that narrow failure is explained. Verify actual iPhone and Android camera results separately. [Scanner PR](https://github.com/Mady356/threadflo/pull/75) |
| CSV/onboarding | Baseline reproduces a success message with zero persisted item and supplier rows. The latest authoritative catalogue item was also absent from the CSV export. Require the independent workstream SHA and evidence before integration. |
| OCR, Vision and Intelligence | Invoice photo and PDF retention passed on the earlier candidate. Provider-based OCR remains gated. Existing Intelligence fixtures passed. Worker-based garment models, research schemas, cross-business learning, source collection and historical adoption stay gated independently. |
| Postgres | Verified in production through a read-only transaction on December 6. 104 ledger rows, final predecessor `20261126154848`. The scanner-extended provisional envelope has 210 migration files on fresh install and 19 changes on the 104-entry predecessor, ending at 123. A restore from the saved production-shaped synthetic backup preserved 306 original table witnesses. Injections after files 8 and 19 rolled back. The production ledger was verified separately. Rebuild the envelope from reviewed files after CSV and AI integration. [Provisional manifest](https://github.com/Mady356/threadflo/blob/a3b7d6f249271a402531b3e993ac7c55dec30487/docs/release/pilot-rc-5f509e81/pending-migrations.json) |
| Restored isolation | The Mac restart cleared temporary files, including the private preview’s certificate files, but the isolated Supabase volume recovered at 123 ledger rows. Scanner grants remain service-only. The approved NetBird Mac peer reconnected. Remote preview requires an available trusted certificate and approved peer reachability. |
| Storage restore | Archived a fictional private PDF, restored it to a separate private bucket, verified SHA-256 and PDF MIME type and confirmed anonymous denial plus signed download. This covers a synthetic Storage object. Production restore still requires the actual object inventory, a verified recovery account and approved loss tolerances. |
| Bridge | Windows x64 Bridge 0.5.1, Electron 44.12.1, source `d265cbbf`, Authenticode `NotSigned`, SHA-256 `48125747e5b710e76f8cc00a19d702280add9e2d2b15c26bf8c5d0910c0fcd31`. Prior VM pairing, re-pairing, Tally identity, downtime recovery, duplicate protection and virtual A4 are retained. The new download passed owner, excluded tenant, staff, anonymous and wrong-version checks against real isolated Auth and private Storage. It delivered exact inert fixture bytes using a no-store redirect. Customer publication stays off. [Signing and publication runbook](https://github.com/Mady356/threadflo/blob/a3b7d6f249271a402531b3e993ac7c55dec30487/docs/release/bridge/signed-pilot-download.md) |

## Independent acceptance

On December 6, the technical health reviewer compared baseline `621489132bd0aa7e1841e19a71ccb6779d9ecf2c` with provisional `a3b7d6f249271a402531b3e993ac7c55dec30487` using real browser sessions and a fictional tenant on the same isolated 123-entry schema. [Sanitized runtime receipt](merchant-independent-acceptance.json)

- Item and supplier CSV each reported success on both revisions. Both committed zero matching rows, confirmed from a fresh authenticated session.
- The new catalogue item was present in the authoritative HTTP read. An export from the already-open screen omitted it on both revisions. A fresh authenticated session exported it correctly.
- Known lot and piece labels reached Search and returned no matches on baseline. On the provisional version both opened the exact stock records. Find, Sales and Production matched case-insensitively, kept unknown results distinct and left inventory unchanged.
- Anonymous, viewer and an owner outside the release allowlist received 401, 403 and 404 from the provisional Bridge download endpoint, all private/no-store with no redirect. The configured inert-object download was exercised separately by the release workstream.

The provisional candidate remains on hold. Independence covers these browser and API results. Final acceptance requires the reviewed CSV and AI inputs, their integrated SHA and the applicable hosted and physical checks.

## Hosting and founder decisions

The Satvaseekr Vercel dashboard displayed a Hobby Fluid Active CPU pause that began December 4 and ends January 3, 2027. It offered **Upgrade to Pro**. The founder can open the team dashboard, verify the quoted plan and elect to upgrade or wait for the quota reset. Published Pro pricing starts at $20/month plus applicable tax and extra usage. Restoration only recovers access to the existing deployed build. Make any production routing decision separately. [Team dashboard](https://vercel.com/satvaseekr) · [Pricing](https://vercel.com/pricing)

Keep production and the active shared integration-test project separate from staging. The authorized local Mac, private NetBird and synthetic Supabase volume remain the $0 internal path. The former private origin was `https://device-qa.threadflo.in:8443`. To restore trusted HTTPS, replace the certificate and key lost during the Mac restart for that hostname and validate the DNS challenge, restrict ingress to approved NetBird peers, then verify sign-in and release identity. A separate Supabase Pro organization with its first Micro staging project starts at $25/month plus applicable tax and overages. Both Free slots remain occupied by production and the shared integration-test project. The inactive Satvaseekr-staging project is not live staging. [Supabase pricing](https://supabase.com/pricing) No new purchase is authorized.

Before publishing Bridge, the founder selects a public-trust publisher and confirms the legal identity and quoted cost. Windows clean-profile first-run and signed release validation need the test VM. A supported predecessor and its checksummed installer are required for a genuine upgrade. Use the first signed release as the baseline for future upgrades if no predecessor can be recovered. Keep automated updates off until the signed feed is independently accepted.

## Day-one capabilities and acceptance

| Capability | Initial disposition |
| --- | --- |
| Purchase, Production, Sales, inventory and Masters | Target day-one. Require a complete final staging transaction journey and a fresh-session reconciliation of records, stock and balances. |
| CSV list import and authoritative exports | Target day-one. Require proof from a second signed-in session and canonical database rows. Reproduce original false-success and missing-export cases before verifying the fix. |
| Barcode and PWA | Target day-one. Exercise printed piece and full lot in Find, Sales and Production. Confirm exact matching regardless of case, contextual status and permission recovery on the actual phones. Reuse accepted iPhone Home Screen, reconnect, camera and PDF evidence if those implementations are unchanged. |
| Photo attachments | Target day-one. Capture or upload originals, reopen from a new session and verify the correct tenant access. |
| Invoice OCR and existing Intelligence | Optional. Accept OCR against reviewed expected fields and safe manual recovery. Accept report data and live questions against known records. |
| Bridge printing | Optional. Sign and verify the installer, then pass clean install, pairing, queue recovery and physical outputs. |
| Tally, Zoho, provider collection, historical adoption, garment AI and learning | Separate gates. Do not enable as part of the manual operations pilot. |

### Final merchant staging script

1. Start a new synthetic organization from the registration screen and complete email verification. Check password recovery, account isolation and the fresh session. Create the shop and godown. Invite a staff member and verify they can see only their granted branch and can perform only their assigned operations.
2. Import known item, supplier and customer lists. Verify rejection of malformed or duplicate rows. Download the authoritative exports and compare independent session views with the server records.
3. Capture a sample invoice photo and upload a PDF. Reopen originals, review expected amounts and lines, then post a purchase. Verify supplier reference, inventory quantity, permanent barcode and amount.
4. Issue material to a worker, receive an accepted quantity, and verify ledger events and location stock. Checkout a sellable piece, record a payment, return that exact piece and record the authorized refund. Confirm one record for each intended effect and correct party and inventory balances from a fresh session.
5. Give the independent technical health reviewer the exact app SHA, database migration ledger and protected origin. Record confirmed defects, static or fixture checks, authenticated synthetic acceptance, managed hosting acceptance, real device acceptance and disabled capabilities.

### One founder-assisted session

Have an iPhone with Safari, an Android with Chrome, the authorized Windows computer, one real Code 128 piece label, one known lot label, a fictional invoice and the physical label and document printers available. Start on the same disposable merchant that has a saved invoice.

1. Open staging on iPhone Safari and its installed app, then Android Chrome and its installed app. Scan the known piece, known lot and unknown code. Deny camera permission once, recover, and check foreground return and duplicate behavior.
2. Photograph an invoice, upload the sample PDF and reopen the saved originals. Share the **posted** invoice from Threadflo through the phone share sheet to Files or another approved private destination. Verify filename, invoice reference, totals and page count.
3. On a clean Windows profile, verify the installer and follow the existing setup to pair. Print one physical label and scan it back. Print A4 and A5, check alignment and legibility, and recover a queued job across restart or printer disconnect. With the disposable Tally company offline, verify printing continues, then restore Tally and independently verify the test accounting queue resumes without duplicating a voucher.

## Production backup and cutover

1. Get explicit approvals for the final SHA and migration package, named operators, write pause, production backup and retention, recovery target, RPO/RTO and separate promotion. Save the current Vercel alias/deployment IDs, all ledger versions, role memberships, expected grants, accounting and stock baselines and the provider and job inventory. Do not use a generic all-pending migration push.
2. Freeze operational writes, Storage upload reservations and all Bridge, accounting, provider, worker and scheduled writers. Let outstanding upload capabilities expire or drain. Reconcile uncertain payments, vouchers and print receipts before recording the cutover checkpoint.
3. Take a checkpoint into the operator-approved encrypted disk. Separately export the Storage inventory and bytes, and verify name, MIME type, size and SHA-256 in a private restoration target. Confirm Auth schema and role coverage and prove sign-in and private object authorization against the restore. Use production commands only in the approved cutover window. [Supabase database backups](https://supabase.com/docs/guides/platform/backups) · [Storage downloads](https://supabase.com/docs/guides/storage/serving/downloads)

```sh
umask 077
: "${THREADFLO_ENCRYPTED_BACKUP_DIR:?Select the approved encrypted destination}"
pg_dump --dbname='service=threadflo_cutover_source_verified_tls' --format=custom --file="$THREADFLO_ENCRYPTED_BACKUP_DIR/database.dump"
pg_restore --list "$THREADFLO_ENCRYPTED_BACKUP_DIR/database.dump" > "$THREADFLO_ENCRYPTED_BACKUP_DIR/database.toc"
(cd "$THREADFLO_ENCRYPTED_BACKUP_DIR" && shasum -a 256 database.dump database.toc > database.sha256 && shasum -a 256 -c database.sha256)
pg_restore --dbname='service=threadflo_disposable_restore_target_verified_tls' --single-transaction --exit-on-error "$THREADFLO_ENCRYPTED_BACKUP_DIR/database.dump"
```

4. Use the final reviewed atomic envelope with the direct TLS connection, checked target identity, advisory lock, bounded lock wait and the original file bytes hashed before execution. Insert the corresponding ledger rows in the same transaction. Validate every row and catalog effect before reopening writes. Zero or all expected new rows are the valid outcomes after interruption.
5. If the client loses the connection during COMMIT, keep the write pause and reconcile the exact ledger and catalog before retry. After a confirmed rollback, verify the original checkpoint and use the preceding compatible application. After commit and before any new writes, verify compatibility and prefer app-only rollback if the previous deployment still fits the expanded schema. After writes reopen, freeze again and reconcile financial, inventory, Auth and Storage changes before a forward fix, app rollback or separately authorized restore.
6. Independently approve the immutable web deployment before assigning app and print aliases. Smoke sign-in, authorization, the operator’s synthetic workflow, printer and accounting queue state, Storage originals and the update marker. Reopen writers progressively, watching for missing or duplicate effects.
