# Interruption safety: Purchase, Sale and Production receive

What staff do when the screen looks stuck, and what Threadflo records. Every
result below was produced in a browser against a disposable local Supabase
stack (real GoTrue, PostgREST and PostgreSQL) and the production Next build of
`codex/merchant-pilot-closure` (568c5b5c) plus this branch. The data is a
fictional cap seller. No phone, camera or printer hardware was used.

## Run it

```bash
npm ci
npx playwright install chromium   # skip where Chromium is preinstalled
bash scripts/integration/interruption-acceptance.sh "$(mktemp -d)/interruption"
```

The script starts its own stack (project `threadflo-interruption`, app port
3283), builds and starts the app, signs up a new business through the ordinary
signup and email confirmation, and writes `interruption/results.json` and
screenshots. `THREADFLO_INTERRUPTION_ONLY="sale,production scan"` runs selected
cases. Where `public.ecr.aws` image layers are blocked, set
`SUPABASE_INTERNAL_IMAGE_REGISTRY=docker.io`. A full run takes about 10 minutes,
most of it the build.

## How each interruption is simulated

| Interruption | Simulation |
| --- | --- |
| Double tap | Two `click()` calls on the same button inside one frame, before React can re-render it as busy. |
| Dropped response | The request reaches the server and commits; the browser then receives a connection reset instead of the reply. |
| Refresh after submit | The request commits, the page reloads before the reply arrives, then staff try again from what the reloaded screen offers. |
| Two tabs | The same purchase, sale or job is open in two tabs and confirmed in both at once. |
| Camera unavailable | Camera permission refused, and separately a browser with no camera API at all. |

Each case then checks PostgreSQL and the API. A final case signs in from a
fresh browser session and compares the Sales catalogue stock, confirmed sales,
cash received and completed jobs with a hand count.

## Results

| Case | What the staff member sees | Recorded |
| --- | --- | --- |
| Purchase · double tap Confirm purchase | Purchase recorded | 1 purchase, 4 pieces, 1 request sent |
| Purchase · reply lost | "Failed to fetch Retry with this same purchase; do not start another." Confirm again | Same purchase returned, no extra pieces |
| Purchase · refresh after submit | Purchase recorded | 1 purchase, 2 pieces |
| Purchase · two tabs | Both tabs succeed (both 200) | 1 purchase, 5 pieces |
| Sale · double tap Finalize invoice | Sales invoice | 1 invoice, 1 cash receipt, 1 confirm request |
| Sale · reply lost | Invoice safeguard, then Check invoice status | 1 invoice, 1 receipt |
| Sale · refresh after submit | The issued Sales invoice | 1 invoice, 1 receipt |
| Sale · two tabs | Second tab: "Another operator changed this visit. Reload the saved version before continuing." | 1 invoice, 1 receipt |
| Sale · one cap in two different sales | Second sale refused (409) | Cap sold once |
| Production · double tap Record receipt | Receipt recorded | 1 receipt, 1 piece back in stock |
| Production · reply lost | "Failed to fetch" with Check save status and Retry identical request | 1 receipt after either button |
| Production · refresh, then Retry identical request | Check save status / Retry identical request, then "Original operation confirmed saved." | 1 receipt, same operation ID |
| Production · two tabs | First tab records; second tab stays on the old job view without a message | 1 receipt |
| Scan · camera refused, typed label of a cap back from the karigar | Item details for that exact piece (after this branch's fix) | n/a |
| Scan · no camera API, typed job slip in lowercase | That job | n/a |
| Fresh session hand count | 26 bought − 5 sold − 0 at karigar = 20 in the Sales catalogue | Stock, ₹2,250 cash and 5 completed jobs match |

## Defect fixed on this branch

A labelled piece that goes to a karigar and comes back keeps its printed label,
but Threadflo stores the earlier states as archived rows with the same barcode.
The label lookup counted those archived rows, so scanning or typing the label of
any cap that had been through a Production job showed **"Several records match"**
in Production, Find and Sales. Staff could not open or sell that piece by its
label.

`supabase/migrations/20261211090000_scanner_current_piece_label.sql` replaces
the read-only `scanner_label_candidates` lookup so an archived row is ignored
when another row with the same barcode is current. It writes no data. The case
fails on the candidate (`ambiguous` in all three workflows) and passes with the
migration. `scripts/scanner-resolution-db-tests.mts` still passes with all 214
migrations replayed.

This migration is not yet in
`docs/release/pilot-rc-5f509e81/pending-migrations.json`. Adding it to the
release is a founder decision.

## Observations, not changed here

- Purchase and Production show the raw browser text "Failed to fetch" when the
  reply is lost. The recovery buttons are right, but the wording does not tell
  staff that the save may already have happened.
- When the same job is received in two tabs, the second tab sends nothing and
  shows no message until it is refreshed. Nothing is double counted.

## Not covered by these browser results

- Real phone camera decoding of a printed label, printer output and label
  legibility. These need a physical device and printer.
- Mobile Safari and Android Chrome background/kill behaviour. Chromium with a
  390 px touch viewport was used.
