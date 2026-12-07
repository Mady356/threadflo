# Operational scanner integration

PR #75 targets the release agent’s confirmed operational baseline `621489132bd0aa7e1841e19a71ccb6779d9ecf2c`. The approved scanner source is `dc2ca1f8d654786cfd9d1e6866a04c8adc68b6dd`. Its only change under `supabase/migrations` is `20261206040000_scanner_label_lookup.sql`, SHA-256 `fae73aea6c8b79f4b92e3afd5f0ce3f985e4f6314a273a5493a088f652d1dee0`.

## Migration acceptance

| Starting point | Result |
| --- | --- |
| Fresh installation | The integrated chain contains 210 files. Previous full Supabase installation and authenticated browser test passed. [Fresh-stack run](https://github.com/Mady356/threadflo/actions/runs/47626425592). |
| Production-shaped synthetic predecessor | The release agent restored the protected 104-entry predecessor in Supabase PostgreSQL 17.6. All 19 pending migrations committed, ending at 123 ledger entries. Faults after files 8 and 19 each rolled back to 104. All 306 original table witnesses survived. The original barcode resolved to the same units and product within its permitted scope. [Release agent’s executed results](../pilot-rc-5f509e81/scanner-replay/replay-evidence.json). |
| Populated corrected candidate | GitHub Actions started the exact 209 baseline files, signed in a new owner, posted a purchase and inserted a legacy lot. The CLI applied the scanner migration to that running database. All seven stock rows retained their IDs, products, barcodes, statuses and quantities. All three scanner functions were security invokers, executable by the service role and unavailable to anonymous and authenticated application roles. |

The release agent owns the [executed order and checksum manifest](../pilot-rc-5f509e81/scanner-replay/scanner-manifest.json). The scanner is file 19 after `20261205014020_accounting_sync_attempt_fences.sql`. The release agent’s executed 19-file manifest digest is `e3a9ac6122c640499d3bc7390998e878d572274c0af1e18336d6c62c34c8616a`. The pilot candidate workflow records that manifest and its rehearsal runner reads it in both fresh and upgrade mode. The repository's original 18-file manifest describes the baseline.

The release agent repeated the upgrade using the runner’s default path at `d61f0cad`. The database stored all 19 SQL hashes in order and reached 123 ledger entries. Injecting faults after files 8 and 19 each restored the 104-entry predecessor. [Default-runner verification](../pilot-rc-5f509e81/scanner-replay/default-upgrade-d61f0cad.json)

## Connected purchase and scanner acceptance

The [hosted integration](https://github.com/Mady356/threadflo/actions/runs/47722215013/job/146312237052) ran on revision `0b74b989bf430ada7b1b76bfddf71cc17dd157ec` with a disposable Supabase stack, an authenticated owner and a purchase posted through the application. Every row below follows identities from that same business and branch.

| Scenario | Observed result |
| --- | --- |
| Issue four labels | Purchase generated Code 128 artwork for four individually tracked pieces. ZXing decoded a scanline rasterized from an actual preview SVG. The decoded value matched an issued inventory barcode. Confirming the 100 × 50 mm print job queued all four exact values on an isolated offline Bridge printer. [Print job](evidence/issued-labels.json) · [Label preview](evidence/purchase-label-preview.png) |
| Find | Lowercase `ficbara0001` opened the stock lot originally recorded as `FICBARA0001`. Lowercase `fic-a-01` opened the catalogue item. The issued purchase label opened its exact piece. [Resolved identities](evidence/connected-labels.json) |
| Production | Scanning the issued piece opened its product with the piece identity visible. Scanning `ISSUE-047` opened its specific active job. [Product screen](evidence/production-issued-piece.png) · [Job and piece IDs](evidence/connected-labels.json) |
| Sales review | The Sales module link opened the catalogue from the scanned job. The original lot required explicit stock selection. Cancelling left the draft empty and the stock snapshot intact. An unknown label offered no add action. Changing a recognized piece’s code invalidated the previous review. [Authenticated piece review](evidence/connected-sales-piece-390.png) |
| Saved draft | The server committed the explicitly confirmed piece. The test discarded the HTTP response and reconciled the saved result through the application. One save request produced one line. A repeated scan was rejected. A second browser profile signed in again and found the same stock ID, product ID, barcode and quantity. All seven inventory rows matched their initial values. [Persisted line and stock counts](evidence/connected-sale.json) · [New-session screen](evidence/fresh-session-duplicate.png) |

The database and HTTP regression also exercise invalid labels, conflicting exact identities, unauthorized businesses, branches and locations, and job lookup under its permitted scope. The browser regression holds the workspace response open on cold entry. Typed input survives the wait and pressing Enter sends no premature lookup.

## Lookup performance

Eight case-insensitive exact calls took **37.7–48.2 ms** on the runner’s PostgreSQL 17.12 database after adding 10,000 stock rows and 1,000 products. The query plan measured 37.743 ms. PostgreSQL used the branch and location primary-key indexes and scanned 10,007 inventory rows and 1,009 products. The query has no dedicated case-folded label index. Production-scale latency remains unmeasured. The benchmark rolled back its rows before the browser workflow. [Timing samples, index inventory, plan and grants](evidence/migration-rehearsal.json)

## Device acceptance

iPhone Safari, iPhone installed PWA, Android Chrome and Android installed PWA are **NOT_RUN**. Equipment or private HTTPS staging was unavailable. The [founder session](founder-device-session.md) covers physical Code 128 output, permission refusal and recovery, lighting, reopening, background return, manual entry and continuous scanning. Hardware, print quality and device-specific decoder behavior require observations from that session.
