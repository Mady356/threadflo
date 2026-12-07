# Merchant customer readiness

The release branch is `codex/merchant-pilot-closure`. Use the exact commit reported by its completed check runs. Main, production and shared integration remain separate. The released app has one lineage and no Control Room or Shared Decisions experiment.

| Reviewed input | Exact source |
| --- | --- |
| Prior release closure and authenticated Bridge download | `a3b7d6f249271a402531b3e993ac7c55dec30487` |
| Barcode and connected printed-label tests | [PR #75](https://github.com/Mady356/threadflo/pull/75), `54347e36aaeacbe48e90143aaa610f1a269bf29e` |
| CSV persistence, authoritative export and verified onboarding | [PR #77](https://github.com/Mady356/threadflo/pull/77), `665e76939b41c945f2ec0fe95ef5ca20b706593b` |
| Targeted OCR and Intelligence review corrections | `c78444d6ad2c1f3e57f083d877d4e8015526297a`, [AI acceptance](../ai-pilot-acceptance/README.md) |

## Migration envelope

The [combined manifest](pending-migrations.json) records all 213 filenames and SHA-256 checksums in order. Its 22 pending files advance the verified 104-entry predecessor to 126. The scanner follows the accepted 18-file envelope. The CSV ledger and catalogue paging migration, the merchant branch registration review, and atomic verified staff acceptance follow the scanner. No experimental schema is in the envelope.

Use the full candidate migration harness on a new loopback Supabase PostgreSQL 17.6 database with the ordinary migration role. For upgrade mode, restore the private synthetic 104-entry predecessor and use the same files. The harness checks hashes and order before connecting, preserves existing records, injects faults mid-envelope and at the last file, and confirms original ledger SQL and permissions after retry. The [scanner postflight](scanner-replay/scanner-postflight.sql) takes `expected_ledger_rows=126` and `expected_latest_version=20261207002036` for the combined upgrade. The historical scanner replay keeps its original defaults.

Use the approved pause, backup and Storage recovery procedure from the [release handoff](https://github.com/Mady356/threadflo/blob/3be6f9e9a27f75767d92527c54e2a23911bb82a8/docs/release/pilot-rc-5f509e81/merchant-pilot-closure.md#production-backup-and-cutover). Its provisional 19-file count is historical. Review the combined manifest and fresh read-only predecessor parity before authorizing any production run. Use one atomic envelope. On an unknown COMMIT, reconcile all 22 ledger entries and current schema before considering a retry. A mixed state is an incident while writes stay paused.

## Independent acceptance

The [baseline audit](https://github.com/Mady356/threadflo/blob/3be6f9e9a27f75767d92527c54e2a23911bb82a8/docs/release/pilot-rc-5f509e81/merchant-independent-acceptance.json) documented false success for item and supplier CSV, stale already-open exports and a known-label redirect that missed exact inventory records. Reproduce those cases on the old release before comparing the integrated build.

On a new synthetic workspace, run the connected fixture against the exact code:

```sh
npm ci --no-fund --no-audit
npx --no-install playwright install chromium
bash scripts/integration/merchant-release-acceptance.sh /absolute/private/merchant-release-results
```

The loopback app uses disposable Supabase, Mailpit, a reserved phone test OTP and synthetic transactions. The receipt covers actual persistence in fresh sessions, a product saved after opening the export screen, the full item set beyond 1,000 records, retries and lost responses, tenant and staff access, no import stock or financial effects, registration, recovery, staff invitation, Purchase, Production, Sales, payment and return. The scanner test posts a Purchase and follows stored labels into exact stock and saved Sales drafts. Verify the configured signed-download path against the approved signed build separately. The synthetic check requires the in-app Bridge installer to remain unavailable without an approved release.

Use the [scanner workflow checklist](../approved-barcode-scanner/founder-device-session.md) and [signed Windows Bridge instructions](../bridge/signed-pilot-download.md) for the separate hardware session. Browser screenshots and keyless or test-OTP runs do not establish physical or hosted results.

## Day-one capability matrix

| Capability | Pilot requirement |
| --- | --- |
| Purchase, Production, Sales, payments, returns, inventory and Masters | Include after integrated synthetic and hosted staging acceptance. Test a correctly scoped merchant and an excluded branch before handing out access. |
| Merchant signup, recovery and staff invitations | Local Mailpit and reserved OTP can cover flows. Hosted SMTP and SMS delivery need explicit acceptance with consenting recipients and the exact staging callback allowlist. |
| CSV import and authoritative catalogue export | Include with saved row receipts, correction downloads, exact branch permissions and retry-safe recovery. The catalogue export is separate from backup and opening balances. |
| Find, Sales and Production scanning | Include once printed labels pass on real iPhone and Android browsers and installed apps. Desktop simulated camera and real stored-label browser proofs retain distinct scopes. |
| PWA and ordinary photos | Preserve the existing install, update, reconnect and attachment flows. Verify iPhone Safari, Android Chrome and the installed apps on staging. Open a real saved invoice from a fresh session and hand it to the native share sheet. |
| Existing deterministic Intelligence reports | Supervised only after signed-in staged role, branch and source accuracy checks. |
| Invoice OCR, live Ask, advanced Vision and product similarity | Leave provider keys and optional flags off in the merchant environment. Continue ordinary photo attachment, saved evidence review and manual invoice entry. A separate authorized synthetic lane may evaluate the opt-in OCR key. |
| Bridge download, printing, Tally and other providers | Enable by capability only after relevant approvals. The internal unsigned installer stays off the merchant route. Signed delivery needs an approved publisher and scoped business configuration. Complete physical printer acceptance and separately gate hosted accounting and external providers. |

## Founder actions

1. **Vercel.** Open the [Satvaseekr dashboard](https://vercel.com/satvaseekr). The previous dashboard check showed a Hobby Fluid Active CPU limit pause that ends January 3, 2027. If immediate restoration is required, review the quote under the team’s **Settings → Billing → Upgrade to Pro**. Pro starts at $20/month before taxes and additional usage. Compare the existing deployment and aliases after recovery. Account restoration is separate from production promotion. [Vercel plan pricing](https://vercel.com/pricing)
2. **Protected staging.** For the authorized $0 device path, sign into the existing NetBird peers, renew the trusted certificate for `device-qa.threadflo.in` with a **fresh** DNS TXT challenge and restrict access to the approved devices. The prior challenge has expired. For managed staging, approve a dedicated isolated Supabase environment and protected Vercel Preview. Both existing Free slots are occupied by production and shared integration. Preserve both. A separate Pro organization with its first project starts at $25/month. [Supabase pricing](https://supabase.com/pricing)
3. **Hosted registration and recovery.** In the isolated Supabase project, open **Authentication → URL Configuration**. Set Site URL to the approved HTTPS staging origin, including its port if applicable. Under Redirect URLs, allow the exact `<origin>/auth/callback` and `<origin>/auth/callback?next=%2Fauth%2Freset-password` from the app. Set up a verified sender under **Authentication → Emails → SMTP Settings**, then configure a separately approved SMS provider for phone authentication and the staff invitation OTP. Test signup, recovery, valid invitation, expiry and cross-branch denial with authorized addresses and phone numbers. Do not enable a production sender during this rehearsal.
4. **Devices and printers.** Bring an iPhone, Android phone, actual piece and lot labels, a posted synthetic invoice, the Windows test computer and physical label and A4 printers. Exercise camera denial and recovery, installed app update, saved invoice sharing, one print of each type, printer disconnect and retry, and the printed label’s return scan. Add A5 if it is in the pilot's printer profile.
5. **Windows distribution.** Sign in to the designated test VM and approve the legal publisher and Authenticode provider. Certum advertises standard cloud signing from €209. SSL.com OV is $129 for one year plus $180 for annual cloud signing, before tax. Verify the timestamped signed package in a clean profile, launch, pair, restart and test upgrade with the checksum-verified predecessor when available. Publish only the signed, approved artifact to the private release bucket. [Certum](https://shop.certum.eu/buy-a-code-signing-certyficate) · [SSL.com OV](https://www.ssl.com/products/software-integrity/code-signing/ov/) · [SSL.com cloud signing](https://www.ssl.com/guide/esigner-pricing-for-code-signing/)
6. **Release.** Approve the exact SHA, complete staging receipt, backup and Storage restore, cutover window, named operator and separate production promotion. Keep provider collection, accounting integrations and historical adoption independently gated.
