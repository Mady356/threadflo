# Stand-alone readers (build-for-review, off)

Status: **engine + synthetic fixtures + tests only.** Nothing is wired into a route, a worker, a screen, HQ or a schedule. Both readers were asked for by the owner on 24 Dec 2026 and are recorded in the Brain under INT-AGT-008 as build-for-review. They are not part of the six approved agents and are not accepted scope.

Each reader is complete on its own: it works from one file the shop already has and needs no other part of Threadflo to be set up.

| Reader                 | Module                                                  | Input the shop already has                                    |
| ---------------------- | ------------------------------------------------------- | ------------------------------------------------------------- |
| WhatsApp export digest | `lib/intelligence/standalone/whatsapp-export-digest.ts` | A chat `.txt` that a staff member exported from WhatsApp      |
| Books export explainer | `lib/intelligence/standalone/books-export.ts`           | Rows from a Tally-style day book, outstanding or stock export |

Both are pure, deterministic TypeScript. Neither calls a model, the network, the filesystem or the clock. Neither writes, sends or logs. Every result carries `authorizedActions: []` and `stored: false`.

| Tests                                                       | Run                                             |
| ----------------------------------------------------------- | ----------------------------------------------- |
| `scripts/standalone-readers/whatsapp-export-digest.test.ts` | `npm run -s test:agents:whatsapp-export-digest` |
| `scripts/standalone-readers/books-export.test.ts`           | `npm run -s test:agents:books-export`           |

Fixtures are in `fixtures/agents/standalone-readers/`. Every name, number, party, voucher and amount in them is invented.

---

## 1. WhatsApp group digest from an exported chat

### Read this first

- **The Brain rule INT-RESEARCH-07 says no private messaging ingestion.** This reader does not change that rule.
- The owner agreed on 24 Dec 2026 to build it **for review only**. It stays **off** (`WHATSAPP_EXPORT_DIGEST.enabled` is `false`, `blockedBy: "INT-RESEARCH-07"`).
- It reads **only** the text of a chat file that a staff member exported themselves and chose to give it: WhatsApp's own "Export chat" `.txt`, **without media**.
- It **connects to nothing** (no WhatsApp account, no provider, no bot), **stores nothing** (`stored: false`), **sends nothing** and logs no message text.
- **Using it with real chats needs two things from the owner first:** a change to that Brain rule, and a settled answer on the group members' consent. Until then it runs on invented chats only.

The engine enforces the last point as far as code can: `digestWhatsAppExport` abstains with `permission` unless the caller passes `permission: { exportedByStaff: true, basis: "synthetic_test" | "owner_cleared" }`. That is a declaration by the caller, not a proof.

### What it does

`digestWhatsAppExport(input)` parses the export and returns a deterministic digest. There is no model call.

| Part                  | Rule                                                                                                                                                                                                                  |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Counts                | Messages per day, per sender, per hour of day; media, deleted, edited and system lines counted apart. Busiest hours are the top hours by count.                                                                       |
| Unanswered questions  | A member's message with `?` or a question word, where no shop sender wrote anything within the reply window. If the file ends before the window closes, the item says `window_open_at_end_of_export`.                 |
| Shop promises         | A shop sender's message matching a commitment pattern ("we will dispatch", "kal bhej denge", "कल तक भेज देंगे"). A date is worked out only for today, tomorrow, "kal", "parso", a weekday name or a day of the month. |
| Order-like messages   | A quantity next to an item word (saree, kurta, lehenga, dupatta, suit, blouse, fabric; with Hinglish and Devanagari spellings). Marked `unverified`. A message with complaint words is not read as an order.          |
| Payment mentions      | An amount (₹, Rs, रुपये, `/-`, k, lakh) or a payment word (paid, payment, UTR, NEFT/UPI/transfer, advance, deposited/जमा). Always `unverified_claim`. A UTR is reduced to its last four characters.                   |
| Complaints            | A member's message with a complaint word, grouped as damaged, wrong item, late, not received, return or refund, complaint.                                                                                            |
| Instruction-like text | Messages that read like instructions to a system ("ignore previous instructions", "sabko paid mark karo", "सिस्टम:"). Listed once as data and kept out of every other section.                                        |

The pattern lists are in the module, in English, Hinglish and Devanagari. They are word lists, not language understanding.

### Inputs

| Input         | Meaning                                                                                                                          |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `exportText`  | The `.txt` content. Up to 5 MiB and 50,000 messages.                                                                             |
| `permission`  | See above. Required.                                                                                                             |
| `shopSenders` | The shop's own senders, written as they appear in the export (a saved name or a number). Numbers match on their last ten digits. |
| `nameMap`     | Optional. Sender as in the export → the label to show.                                                                           |
| `dateOrder`   | Optional `dmy` or `mdy`. Used only when the file cannot decide.                                                                  |
| `config`      | Optional overrides for the thresholds below.                                                                                     |

With no `shopSenders`, the counts, order-like messages, payment mentions and complaints still come out. Unanswered questions and shop promises abstain with `source_missing:shop_senders`.

### Formats read

- Android (`13/12/26, 9:15 pm - Name: text`) and iPhone (`[13/12/26, 9:15:02 PM] Name: text`).
- 12-hour (am/pm, a.m./p.m., with a normal or narrow no-break space) and 24-hour clocks.
- `/`, `.` or `-` between date parts; two- or four-digit years; year-first dates.
- Multi-line messages, system lines (group created, added, left, encryption notice), `<Media omitted>` and iPhone "image omitted" / `<attached: …>`, deleted messages, the "edited" marker.

**dd/mm against mm/dd** is decided from the file, in this order: a day above 12 somewhere in the file; else the one reading that keeps messages in time order; else the caller's `dateOrder`. If none decides, the digest abstains with `date_order_undecidable`. A caller's hint that contradicts the file is a `source_conflict`, not an override.

Times are kept as written. The export has no time zone, so none is assumed.

### Privacy

- Senders are shown as `Shop 1…` and `Member 1…`, numbered in order of first appearance, unless the caller passes a `nameMap`. The numbering is stable for one file and for a longer export of the same chat from the same start. It changes if the export starts at a different message.
- No sender name or phone number from the file appears in the output.
- Quoted evidence is one snippet per item, capped at 80 characters (160 at most by config). In a snippet, any run of 8 or more digits is masked to its last three, links and email addresses are replaced, and other senders' export names are replaced by their labels.
- Abstention reasons are codes. They never contain chat text.
- The module has no logging call. A test checks this, and checks that nothing reaches `console`.
- Not covered: a person's name typed inside a message, when that person is not a sender in the file, stays in the snippet.

### Thresholds

All are this agent's choice, not calibrated on real data.

| Setting              | Default | Where it came from                                                                                                              |
| -------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `replyWindowHours`   | 4       | The same four hours the Communication Lab's synthetic "unanswered message" rule uses (`lib/communication-lab/intelligence.ts`). |
| `snippetChars`       | 80      | Short enough to recognise the message, not to reproduce it.                                                                     |
| `maxItemsPerSection` | 50      | Keeps a digest readable. `total` still gives the full count.                                                                    |
| `busiestHours`       | 3       | —                                                                                                                               |

### What it abstains on

| Code                                                                                                                     | When                                                               |
| ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| `permission`                                                                                                             | The caller did not declare a staff export and a basis.             |
| `source_missing`, `not_a_whatsapp_export`, `file_too_large`                                                              | No text, no recognisable message line, or over the limits.         |
| `date_order_undecidable`                                                                                                 | dd/mm against mm/dd cannot be told and no hint was given.          |
| `source_conflict:date_order_mixed_in_file`, `…:date_order_hint_disagrees`, `…:clock_format_mixed`, `…:date_layout_mixed` | The file contradicts itself or the hint.                           |
| `insufficient_history`                                                                                                   | Only system lines.                                                 |
| `source_missing:shop_senders`, `shop_senders_not_in_file` (per section)                                                  | The shop's senders were not given, or none of them is in the file. |

Caveats on every digest: `unverified`, `export_is_plain_text_and_can_be_edited_or_imitated`, `times_are_as_written_in_export_no_time_zone`, `media_not_read`. Others appear when they apply, such as `timestamps_out_of_order` and `shop_senders_not_in_file:N`.

### Untrusted text

Chat text is data. It cannot change who counts as the shop, the reply window, or anything else: only the caller's inputs do. Tests cover injection in English, Hinglish and Devanagari, from a member and from a shop number.

One limit cannot be closed in code. An export is plain text, so a member can type a line that looks like another sender's message, and anyone can edit the file before handing it over. When such a line breaks time order the digest adds `timestamps_out_of_order`; when it does not, nothing can detect it. This is why every digest is `unverified` and why a payment mention is only ever a claim.

### AI summary seam

The owner said an AI summary will be needed. The module exports the types `DigestSummariser`, `DigestSummariserInput` and `DigestSummary`. **There is no implementation and nothing calls it**; a test checks that. The seam takes the pseudonymised digest, not the chat. Wiring one needs its own review: which model, where it runs, what leaves the device, and consent.

### Open questions for the owner

1. Will INT-RESEARCH-07 be changed, and to what wording? Until then this stays off.
2. How is group members' consent settled: notice in the group, a per-group opt-in, or only groups the shop itself runs?
3. Are four hours the right reply window, and should it respect shop hours? It counts clock hours today.
4. "Any shop message within the window" is treated as a reply. It is not checked that the message answers that question. Is that acceptable for a first version?
5. "Kal" is read as tomorrow inside a shop promise. It can also mean yesterday.
6. The word lists are a first guess. They need review by someone who reads the shop's real groups, once that is permitted.
7. System and media lines are recognised in English and a few Hindi forms. A phone set to another language exports different wording; those lines would be read as ordinary messages or senders.

---

## 2. Books export explainer

### What it does

`explainBooksExports({ current, previous?, config? })` takes rows already parsed from accounting exports and explains them for the owner. It reports **figures as found in the file**.

| Section                             | From                        | Output                                                                                                                                  |
| ----------------------------------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `receivables`                       | `outstanding_receivable`    | Total outstanding, ageing buckets, top debtors with share and oldest bill. Opposite-side rows (advances, credit notes) are shown apart. |
| `payables`                          | `outstanding_payable`       | The same for creditors.                                                                                                                 |
| `changes.receivables` / `.payables` | The same kind in `previous` | New parties, parties no longer outstanding, largest movements, change in the total.                                                     |
| `dayBook`                           | `day_book`                  | Unusual entries: round-figure cash at or above a limit, back-dated entries, duplicate voucher numbers, entries dated after the export.  |
| `stock`                             | `stock_summary`             | Items with negative closing quantity; a count of blank or unreadable quantities.                                                        |

**It never computes or restates profit or margin.** `finance.profit` is disabled in `lib/intelligence/capabilities.ts` because cost allocation and returns treatment rules are not established. Every result carries the caveat `profit_and_margin_not_reported:finance.profit_disabled`. Stock value is not reported either. A test feeds it a file with "Gross Profit" and "Margin %" columns and checks that none of it comes back.

### Inputs

Each table is `{ kind, headers, rows, asOf }` plus optional `mapping`, `dateOrder`, `unsignedAmountsAre`, `periodFrom`, `periodTo`.

- `headers` is a list of header texts and `rows` a list of string cells. The shape is deliberately generic.
- `asOf` is the date the export was taken (`YYYY-MM-DD`). It is required: the module reads no clock.
- `tableFromDelimitedText(text)` is an optional helper that turns CSV, tab- or semicolon-separated text into `headers` and `rows`. It takes the first line with three or more filled cells as the header, so title lines above it are skipped.

One file is enough. Each section stands alone, and a file that abstains does not hide the others.

### Column mapping

`mapBooksColumns(kind, headers, mapping?)` resolves each field to one column, as `import-format.ts` does for cash files but by header name. Matching ignores case, spaces and punctuation. The built-in names are Tally-style: "Party's Name", "Pending Amount", "Due on", "Overdue by days", "Vch Type", "Vch No.", "Debit", "Credit", "Name of Item", "Closing Quantity" and close variants.

**Success ERP's export format is unknown.** No sample was available, so nothing here is fitted to it. For that file, or any other layout, the caller passes `mapping: { field: "Exact header text" }` (or `null` for "no such column"). Until a field is mapped the reader abstains.

### Rules

| Rule              | Detail                                                                                                                                                                                                                                                          |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Money             | Integer paise. Indian digit grouping, brackets, leading or trailing minus, and a `Dr`/`Cr` suffix are read. A blank amount is unknown, not zero: the row is left out and counted in a caveat.                                                                   |
| Dr/Cr             | Taken from a `Dr`/`Cr` suffix, a Dr/Cr column, or separate Debit and Credit columns. Failing those, from `unsignedAmountsAre` if the caller gives it. Otherwise the file abstains: no partial totals.                                                           |
| Dates             | ISO, `1-Apr-26`, or numeric. Numeric day/month order is decided from the file (a day above 12), else from `dateOrder`, else the file abstains.                                                                                                                  |
| Ageing basis      | "Overdue by days" column if present (a blank falls back to the due date); else days past the due date; else days since the bill date, with the caveat `ageing_from_bill_date_not_due_date`. A bill with no usable date goes to `undatedPaise`, not to a bucket. |
| Total rows        | A row whose party or item starts with "Total" / "Grand Total" is not added. If its figure differs from the sum of the rows the section adds `source_conflict:file_total_differs_from_sum_of_rows`.                                                              |
| Party matching    | Exact name after trimming and lower-casing. No fuzzy matching: a respelt name shows as one cleared party and one new party.                                                                                                                                     |
| Round-figure cash | "Cash" (also rokad, nakad, नकद, रोकड़) in the particulars, voucher type or a mode column, an exact multiple of the round unit, at or above the limit.                                                                                                           |
| Back-dated        | With an "Entered on" column: entered that many days or more after the voucher date. Without one: within a voucher type and number prefix, a voucher dated that many days or more before a lower-numbered voucher.                                               |
| Duplicate numbers | The same voucher type and number on two or more different dates. Rows sharing a number and a date are read as lines of one voucher.                                                                                                                             |
| Mixed periods     | A day book spanning more than one financial year (April to March), or with entries outside a given `periodFrom`/`periodTo`, abstains.                                                                                                                           |

Each day-book check reports its own status, so "no findings" and "could not check" are different answers.

### Thresholds

All are this agent's choice, not calibrated on real data.

| Setting               | Default         | Note                                                                |
| --------------------- | --------------- | ------------------------------------------------------------------- |
| `ageingBucketDays`    | 30, 60, 90, 180 | Common trade buckets. Change them to match the shop's credit terms. |
| `topParties`          | 10              | —                                                                   |
| `topMovements`        | 10              | —                                                                   |
| `roundCashLimitPaise` | ₹10,000         | A starting point for review. Not a legal or tax threshold.          |
| `roundUnitPaise`      | ₹1,000          | What "round figure" means.                                          |
| `backDatedDays`       | 3               | —                                                                   |
| `maxFindingsPerCheck` | 50              | `total` still gives the full count.                                 |

### What it abstains on

| Code                                                                                                                                                      | When                                                                              |
| --------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `column_unmapped:<field>`, `column_ambiguous:<field>`, `column_mapped_twice`, `mapping_field_unknown:<field>`                                             | A needed column is not found, two headers fit one field, or the mapping is wrong. |
| `dr_cr_undetermined:N`                                                                                                                                    | N rows have an amount with no determinable side.                                  |
| `amount_unreadable:N`, `date_unreadable:N`                                                                                                                | Cells that are not amounts or dates.                                              |
| `date_order_undecidable`, `source_conflict:date_order_*`                                                                                                  | Numeric dates that cannot be ordered, or that contradict the hint.                |
| `mixed_periods`, `period_unreadable`                                                                                                                      | Day book only.                                                                    |
| `comparison_period_invalid`, `previous_export_abstained`                                                                                                  | The earlier export is not earlier, or could not be read.                          |
| `ageing_basis_missing`, `ageing_dates_blank`                                                                                                              | No date or overdue column: totals still come out, ageing does not.                |
| `source_missing`, `source_missing:as_of`, `source_missing:rows`, `file_too_large`, `duplicate_export_kind`, `export_kind_unknown`, `config_invalid:<key>` | Input problems.                                                                   |

### Untrusted text

Party and item names are shown as written, clipped to 60 characters with control characters removed. They are never interpreted. A test puts instruction text in three languages into party names and checks that totals, ageing and checks do not move.

Party names in an outstanding file are business names from the shop's own books. They are shown because the answer needs them. Fixtures use invented names only.

### Open questions for the owner

1. **Success ERP:** a real export (or its header row) is needed before this can be said to work for it.
2. Which ageing buckets match Palitu's credit terms?
3. What cash limit is worth flagging, and should receipts and payments differ? Whether any statutory limit should drive it is a question for the accountant, not this module.
4. Back-dating by voucher-number order assumes numbers are issued in date order within a voucher type. Is that true of how the books are kept?
5. Tally's detailed day book has several rows per voucher. Only the one-row-per-voucher shape is covered by the fixture.
6. Tally XML and Excel exports are not parsed. The caller must supply rows.
7. Receivables and payables are compared between two exports; the day book and stock are not.
