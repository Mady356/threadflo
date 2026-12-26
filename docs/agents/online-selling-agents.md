# Online-selling agents (build for review)

Status: **engines, synthetic fixtures and tests only.** Requested by the owner on 24 Dec 2026 and recorded under INT-AGT-008 as build-for-review. They are not among the six approved agents and are not accepted scope. Nothing is scheduled, wired to a route, shown in the app or registered in `lib/intelligence/capabilities.ts`, so nothing runs unless a caller imports a module. The Brain was not re-read for this build; the limits below are the ones given in the build brief.

Three capabilities, each complete on its own from a file a shop already has:

| #   | Capability               | Module                                                        | Works from                                                |
| --- | ------------------------ | ------------------------------------------------------------- | --------------------------------------------------------- |
| 13  | Listing health           | `lib/intelligence/online-selling/listing-health.ts`           | A Shopify products export (CSV)                           |
| 15  | Review digest            | `lib/intelligence/online-selling/review-digest.ts`            | Review rows from any export                               |
| 16  | Marketplace payout audit | `lib/intelligence/online-selling/marketplace-payout-audit.ts` | A marketplace settlement report and the shop's order list |

Shared helpers are in `lib/intelligence/online-selling/shared.ts` (CSV reading, rupee text to paise, ISO dates, safe snippets, stable hashes).

## Rules all three follow

- Pure and deterministic. They read a snapshot and propose. No network, database, clock or model. The caller passes `asOf`.
- They never write, send or publish. Every report, fix, finding and handoff carries `authorizedActions: []`.
- Unknown is never zero. A missing column, an unreadable amount or an untracked stock level leaves the check out and adds a caveat.
- Money is integer paise. Rupee text is converted exactly, or not at all (`paiseFromText` returns `null` for `12.345`).
- Text from files (product titles, review text, penalty reasons, header names) is untrusted data. It is only ever cut, cleaned and quoted. Each capability has an injection test.
- Items carry a stable `fingerprint` (what the item is about) and a `revision` (changes when its evidence changes).
- No customer details are read or stored. The input types have no field for a customer name, phone, address or note.

## Tests

| Script                                         | File                                                      | Fixture (all fictional)                                            |
| ---------------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------ |
| `npm run test:agents:listing-health`           | `scripts/online-selling/listing-health.test.ts`           | `fixtures/agents/online-selling/shopify-products-export.csv`       |
| `npm run test:agents:review-digest`            | `scripts/online-selling/review-digest.test.ts`            | `fixtures/agents/online-selling/reviews.json`                      |
| `npm run test:agents:marketplace-payout-audit` | `scripts/online-selling/marketplace-payout-audit.test.ts` | `fixtures/agents/online-selling/settlement.csv`, `shop-orders.csv` |

All three are in `SUITES` in `scripts/ci/fast-checks.mjs`.

---

## 13. Listing health

### What it does

`listingHealth(input)` returns a ranked list of things to fix in a shop's Shopify listings. It never writes to Shopify.

### Inputs

Stand-alone: `listingsFromShopifyProductCsv(csv)` turns a Shopify products export into `{ products, variants }`. The columns it reads, by header name: `Handle`, `Title`, `Status`, `Option1..3 Name`, `Option1..3 Value`, `Variant SKU`, `Variant Barcode`, `Variant Inventory Tracker`, `Variant Inventory Qty`, `Variant Price`, `Variant Compare At Price`, `Image Src`, `Image Alt Text`. Image addresses are used only to count images and are not kept.

Richer, all optional:

| Input       | Shape                                                                                                                         | Source                                                                                                         |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `variants`  | `{ id, productId, productTitle, options, sku, inventoryItemId }` + optional `barcode`, `available`, `price`, `compareAtPrice` | A structural superset of `variantRow()` in the draft Shopify reader (PR #189), so its rows pass in as they are |
| `stock`     | `{ id, available }`, `available: null` when Shopify does not track                                                            | The reader's stock level rows                                                                                  |
| `products`  | `{ id, title, status, images: [{ alt }] }`                                                                                    | The export. The reader does not read status, prices or images today                                            |
| `mappings`  | `{ shopifyVariant, status, threadfloVariant }`                                                                                | A subset of `VariantMapping` in `lib/provider-normalizers/variant-mapping.ts`                                  |
| `threadflo` | `{ variantId, sellable, pricePaise, compareAtPaise }`                                                                         | Supplied by the caller. This module does not read Threadflo                                                    |

Nothing is imported from the reader branch.

### Findings

| Kind                                    | Severity | Rule                                                                                             |
| --------------------------------------- | -------- | ------------------------------------------------------------------------------------------------ |
| `negative_stock`                        | high     | Tracked stock below zero, whatever the status                                                    |
| `all_variants_out_still_active`         | high     | Product is active and every variant has known stock of zero or less                              |
| `stock_in_threadflo_listing_not_active` | high     | Verified variant, Threadflo sellable above zero, listing draft or archived                       |
| `price_mismatch`                        | high     | Verified variant, both prices known and different                                                |
| `compare_at_below_price`                | medium   | Compare-at price lower than the selling price                                                    |
| `active_variant_out_of_stock`           | medium   | Product is active, this variant has zero stock, and not every variant is out                     |
| `compare_at_mismatch`                   | medium   | Verified variant, both compare-at prices known and different                                     |
| `duplicate_sku`, `duplicate_barcode`    | medium   | The same SKU or barcode (case and spacing ignored) on more than one variant in the shop          |
| `duplicate_option_values`               | medium   | Two variants of one product with the same option combination                                     |
| `no_images`                             | medium   | The export lists no image for the product                                                        |
| `few_images`                            | low      | Fewer than `minImages`                                                                           |
| `missing_alt_text`                      | low      | Images with empty alt text                                                                       |
| `missing_size_option`                   | low      | No option named Size, unless the title has a word in `noSizeWords`                               |
| `missing_size_value`                    | low      | Some variants have a blank size while the product has a size option                              |
| `option_value_spelling_varies`          | low      | One option value written in more than one way (`Red`, `red`)                                     |
| `variants_without_verified_mapping`     | low      | Only when `mappings` is supplied. One per product; the variants are also in `unverifiedVariants` |

Rank is severity, then the order of the table, then product title.

### Verified mapping (INT-CORE-002)

A Shopify variant is compared with Threadflo only when exactly one mapping row for it has `status: "confirmed"`, and that Threadflo variant is confirmed for no other Shopify variant. Proposed, ambiguous, rejected and missing mappings are listed with reason `not_confirmed` or `no_mapping`. Two Shopify variants on one Threadflo variant, or one Shopify variant confirmed to two, get reason `mapping_conflict`, and neither is compared. Stock is never pooled across variants and SKUs or titles are never used to guess a match.

### Thresholds

| Setting           | Default                                                                     | Where it came from                               |
| ----------------- | --------------------------------------------------------------------------- | ------------------------------------------------ |
| `minImages`       | 3                                                                           | This agent's choice, not calibrated on real data |
| `staleAfterHours` | 48                                                                          | This agent's choice, not calibrated on real data |
| `noSizeWords`     | saree, sari, dupatta, stole, shawl, scarf, fabric, potli, clutch, jewellery | This agent's choice, not calibrated on real data |

### What it abstains on

- `mapping_not_supplied:threadflo_checks_skipped`: no mappings, so no Threadflo check runs.
- `source_missing:status|stock|images:<n>_products`: the product's status, a variant's stock or the image list is not in the input. Stock findings other than negative stock need a known `active` status.
- Untracked variants (`available: null`) are unknown, not zero. In the CSV, an empty `Variant Inventory Tracker` means untracked.
- `source_missing:column:<name>` from the CSV reader when a column is absent.
- `source_stale:shopify`, `source_stale:threadflo`, `source_missing:shopify_date`: age of the data against `asOf`. Findings are still listed.
- `source_conflict:variant_repeated`, `source_conflict:stock_repeated`, `source_conflict:mapping`, `source_conflict:threadflo_variant_repeated`: the repeated item is left out of the affected checks.
- `price_unreadable:<n>_variants`.
- Threadflo facts that are `null` or missing for a verified variant: no comparison.

### Open questions

1. The export's column names are written here as this build expects them. They have not been checked against a real export from the pilot shop.
2. The export has no Shopify variant ids, so export rows get ids like `csv:<handle>:<n>` and cannot be joined to Threadflo mappings. The Threadflo checks need variant ids from the reader. Should the reader also read status, prices, barcode and images, so one read feeds everything?
3. Which side is right in a price mismatch is not decided here. The fix says only that they differ.
4. Is a compare-at price equal to the price worth a finding? Today only lower is flagged.
5. `noSizeWords` and the severities are guesses. Which products does the owner expect to have a size?
6. Stock is one number per variant. Shopify locations are not considered.

---

## 15. Review digest

### What it does

`reviewDigest({ asOf, reviews })` groups reviews by product and counts complaint themes from a fixed phrase table. It compares each theme's share with the window before and proposes handoffs to the part of the shop that can act. The comparison is between two past periods. It is not a forecast.

### Inputs

Review rows: `{ rating, text, date, productRef, variantRef }`, from any source. `rating` is 1 to 5; anything else is "rating unknown". `date` is an ISO date. No other field of a row is read, so a reviewer name column in the export is ignored and can never reach the output.

### Themes and routes

| Theme                                | Example phrases (English, Hinglish)                    | Handoff route    |
| ------------------------------------ | ------------------------------------------------------ | ---------------- |
| `size_runs_small`, `size_runs_large` | "runs small", "too loose", "size chota", "dheela hai"  | `size_chart`     |
| `colour_differs`                     | "colour is different", "rang alag", "photo jaisa nahi" | `listing_photos` |
| `stitching_finish`                   | "loose threads", "silai kharab", "dhaga nikal"         | `quality_check`  |
| `delivery_delay`                     | "delivery was late", "der se aaya"                     | `courier`        |
| `fabric_quality`                     | "poor quality", "kapda kharab"                         | none yet         |
| `packaging`                          | "poor packaging", "packing kharab"                     | none yet         |
| `value`                              | "not worth", "paisa barbaad", "mehenga"                | none yet         |

The full table is `THEME_PHRASES`. Matching is on lower-cased text with punctuation removed, on whole words. A review counts once per theme. An English negator (`not`, `no`, `never`, `isn't`, `wasn't`) in the two words before a phrase cancels that match. Only complaints are themed; praise is not.

A handoff is a plain object: `{ kind: "review_theme_handoff", route, productRef, themes, mentions, reviews, ask, caveats, fingerprint, revision, authorizedActions: [] }`. Nothing is sent to anyone.

### Output per product

Reviews in the window and in the window before, known ratings and their average (times 100), and for each theme: mentions, share in basis points, the previous mentions and share, a trend (`up`, `down`, `flat`, `insufficient_history`), the variant refs mentioned, and at most two snippets. A snippet is up to 80 characters around the matched phrase, with links, e-mail addresses, long digit runs, braces and control characters removed. A review with no matched phrase is never quoted.

### Thresholds

| Setting        | Default | Meaning                                                          | Where it came from                               |
| -------------- | ------- | ---------------------------------------------------------------- | ------------------------------------------------ |
| `windowDays`   | 30      | Length of the window and of the one before                       | This agent's choice, not calibrated on real data |
| `minReviews`   | 5       | Reviews of a product needed for a handoff or a trend             | This agent's choice, not calibrated on real data |
| `minMentions`  | 3       | Mentions of a route's themes needed for a handoff                | This agent's choice, not calibrated on real data |
| `trendPoints`  | 10      | Share must move this many percentage points to be `up` or `down` | This agent's choice, not calibrated on real data |
| `maxSnippets`  | 2       | Snippets per theme                                               | This agent's choice                              |
| `snippetChars` | 80      | Snippet length                                                   | This agent's choice                              |

### What it abstains on

- `insufficient_sample` on a product with fewer than `minReviews` in the window: counts are shown, no handoff, no trend.
- `insufficient_history` on a product with fewer than `minReviews` in the previous window, and `insufficient_history:export_does_not_cover_previous_window` when the file does not reach back that far. A handoff can still be proposed from this window's counts, carrying the caveat.
- `date_unreadable`, `product_ref_missing`, `dated_after_as_of`: those reviews are left out and counted in a caveat.
- `duplicate_reviews`: the same product, variant, day, rating and text is counted once.
- `rating_unknown:<n>`: left out of the average, still read for themes.
- `as_of_unreadable`, `source_missing:reviews`: an empty report.

### Open questions

1. The phrase table is written from general knowledge of how such complaints are worded. It has not been checked against real reviews of the pilot shop, and it only covers Hinglish in Latin script (no Devanagari, Tamil or other scripts).
2. Negation is handled only for an English negator before the phrase. "Chota nahi hai" would still count as a size complaint.
3. Fabric, packaging and value complaints have no route. Who should receive them?
4. Reviews without a product reference are left out. Should there be a shop-level bucket?
5. Where would the review export come from for the pilot shop (a Shopify review app, a marketplace, a sheet)? No source is assumed.
6. A snippet can still contain a name if the customer typed one inside the review text. Only links, e-mail addresses and long numbers are masked.

---

## 16. Marketplace payout audit

**It is not known whether any pilot shop sells on a marketplace.** This capability is generic for that reason. It has no marketplace's fee rules, settlement cycle or column names built in. The only numbers it uses are the settlement file's own columns and, if the shop supplies one, an explicit rate card.

### What it does

`payoutAudit(input)` checks a settlement report line by line against its own columns, and against the shop's own order list for that marketplace. It reports findings with the rupees in question per kind, in paise.

### Inputs

1. **Settlement or payout report**: rows keyed by the file's headers (`csvRecords` reads a CSV into that shape).
2. **Column mapping** (`ColumnMapping`): which header is the order id, sale amount, commission, shipping fee, other fees (a list), penalties, penalty reason, tax collected / TCS / TDS (a list), returns, net payout, settlement date and payout id. Order id, sale amount and net payout are required. `suggestColumnMapping(headers)` gives a first guess from generic header words. It returns `missing` required fields, `ambiguous` fields that two headers could fill (none is chosen) and `unmapped` headers. A person confirms the mapping; `ignored` lists columns confirmed not to be deductions.
3. **Shop order list** (optional, enables the shop checks): `{ orderId, saleAmountPaise, shippedAt, cancelled, returnReceived }`. `shopOrdersFromRecords(rows, columns)` builds it from the shop's own file.
4. **Rate card** (optional): `{ commissionBp, shippingFeeMaxPaise, otherFeesMaxPaise }`, typed in by the shop. No default.
5. **Stated payouts** (optional): `{ payoutId?, totalPaise }`, what the marketplace says it paid.
6. **Settlement period** (optional): the dates the file covers.

Deductions may be written as positive or negative numbers. `deductionSign` says which. When it is not given it is inferred from which sign is more common, with the caveat `deduction_sign_inferred:<sign>`.

### Findings

| Kind                                 | Rule                                                                                                          | Amount in question                       |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `paid_short`                         | Net payout is less than sale minus the line's stated deductions                                               | The gap                                  |
| `paid_more_than_stated`              | Net payout is more than sale minus the stated deductions                                                      | The gap                                  |
| `fee_above_rate_card`                | Rate card supplied, line has a sale, and commission, shipping or other fees exceed the card                   | The excess                               |
| `penalty_charged`                    | A penalty on the line. Evidence carries the file's reason as a snippet of up to 60 characters                 | The penalty                              |
| `return_deducted_no_return_received` | A return deduction on an order the shop marks `returnReceived: false`                                         | The deduction                            |
| `shipped_not_settled`                | A shop order, not cancelled, absent from the file, shipped `unsettledAfterDays` or more before the period end | The shop's sale amount, or unknown       |
| `duplicate_deduction`                | The same fee amount on more than one line of one order, where at most one of those lines carries a sale       | The repeated amount                      |
| `duplicate_line`                     | Two identical lines with a sale for one order                                                                 | Unknown (it may be in the shop's favour) |
| `payout_total_mismatch`              | Stated payout total differs from the sum of the net payout lines                                              | The difference                           |
| `sale_amount_differs`                | The shop's sale amount differs from the file's for the order                                                  | The difference                           |
| `settled_order_not_in_shop_list`     | An order in the file that the shop's list does not have                                                       | Unknown                                  |

`inQuestionByKind` gives findings, paise and the count with unknown amount for each kind. Kinds can overlap on the same rupees, so there is no grand total. Findings are ranked by amount.

### Thresholds

| Setting              | Default | Where it came from                                                                        |
| -------------------- | ------- | ----------------------------------------------------------------------------------------- |
| `unsettledAfterDays` | 30      | This agent's choice, not calibrated on real data, and not any marketplace's payment terms |
| `tolerancePaise`     | 100     | This agent's choice, to absorb rounding                                                   |

### What it abstains on

- `source_missing:shop_orders:shop_checks_skipped`: only the file was supplied. Line checks, penalties, duplicates and the payout total still run.
- `mapping_incomplete`, `mapping_names_columns_not_in_file:<n>`: no findings at all.
- `column_not_mapped:<field>`: the check that needs the field is skipped.
- `unmapped_amount_columns:<n>`: some column with amounts is neither mapped nor ignored. Every `paid_short` and `paid_more_than_stated` finding then carries `unverified:unmapped_amount_columns`, because a deduction may be hiding there.
- `amount_unreadable:<n>_lines_not_checked`: a sale, net or deduction cell that is not a number. The line is left out of every amount check.
- `blank_deduction_cells_read_as_nothing_deducted:<n>`: a blank deduction cell is read as "the file deducts nothing here". A blank sale or net payout is unknown and the line is not checked.
- `rows_without_order_id:<n>_left_out`, and the payout total is then not checked, since those rows may be part of it.
- `return_status_unknown:<n>_orders_not_checked`: a return was deducted and the shop's list does not say whether the piece came back.
- `settlement_period_unknown:unsettled_check_skipped`: no period was given and the file has no mapped settlement date. With a date column and no period, the latest date in the file is used and the caveat `settlement_period_end_taken_from_latest_date_in_file` is added.
- `shipped_date_unknown:<n>_orders_not_checked`; `unverified:cancelled_status_unknown` on an unsettled order whose cancelled status is not known.
- `deduction_sign_mixed:credits_or_reversals_present`: both signs appear in fee columns.
- `source_conflict:shop_order_repeated:<n>`: an order id that appears twice in the shop's list is not checked.
- `payout_not_in_file:total_not_checked`, `column_not_mapped:payoutId:payout_total_not_checked`.

### Open questions

1. Does any pilot shop sell on a marketplace, and which one? Until a real settlement file is seen, the header hints and the one-line-per-order-event model are untested against reality.
2. Order ids are matched exactly after removing spaces and upper-casing. Marketplaces that use sub-order or item ids would need the shop to map the right column.
3. `paid_short` trusts the mapping. A fee column mapped wrongly, or ignored wrongly, produces a wrong gap. The audit warns about unmapped amount columns but cannot tell whether a mapped one is right.
4. Tax columns are treated as amounts taken from the payout. Tax shown for information only, and not deducted, must be put in `ignored`.
5. The rate card is one commission rate for all lines. Category or price-slab rates are not modelled.
6. This does not compute profit or margin, and does not touch GST filing. It only says whether the payout matches the file and the shop's list.
7. Where should findings go once reviewed: the cash reconciliation agent's cases, or a list of their own?
