# Customer Assistance: help with one pasted message

Status: **design, implementation and offline tests only.** It is off: there is no route, UI, worker or connector. It has not been run against live data. It replaces the earlier Customer Inbox draft (#144). That draft conflicted with the Brain, as recorded in Brain 08 INT-AGT-008.

## Why it changed

The earlier draft read whole WhatsApp and Instagram threads. Three Brain rules rule that out:

- **INT-AGT-006 (Customer Assistance, staff-first).** Assistance works from the record already open in Ask or a product or order screen. It "should not require copying every message, an extra customer database … or ambient recording". Broad messaging automation is deferred.
- **INT-W01.** Needs Attention "should not become a generic chat inbox".
- **INT-RESEARCH-07.** Private messaging ingestion is excluded.

This version is an optional helper inside the approved Customer Assistance agent:

- A staff member pastes **one** message while a product or order is open.
- Nothing reads a channel, a thread or a sender.
- The message is not stored. The result carries a digest of it, never the text.
- The staff member sends any reply themselves, through the customer's usual channel.

## What it does

`assistWithMessage(input)` in `lib/intelligence/customer-assistance-message/engine.ts` takes these inputs:

- the pasted text
- the open record (`{ kind: "order", reference }` or `{ kind: "product", skus }`), if one is open
- a catalogue snapshot
- reviewed product facts
- optionally, the order references Sales knows

It returns:

- **Analysis.** The message is sorted into one of: product request, order status, return or complaint, payment claim, compliment or other, or `unclear` (listing the possible classes). The rules behind each are listed. Products are matched against the catalogue, including Hinglish colour words such as "neela" and "kaala". With a product open, "this" or "it" means that product. Its variants are narrowed by the size and colour mentioned; anything still ambiguous becomes a question.
- **Order.** The open order comes first. A different order named in the text becomes a question; it is never a switch. With no order open, a reference in the text is used only when Sales knows that order.
- **Payment claim.** "I paid" becomes an unverified claim for Cash to check. Nothing is ever marked paid.
- **Unmet requests.** Anything out of stock, short of stock or not in the catalogue. These are returned for staff to see and never saved. INT-EXP-003 keeps question capture optional.
- **Open questions** for staff, and a `needsStaff` flag.
- **A draft reply** built only from reviewed facts, using the same field and basis rule as `product.customer_reply` (a test checks this). Stock, price, order status, returns and payment always appear as "[Staff to confirm: …]". `sent` is always `false`.
- **Size advice** (`sizeAdvice`) and **care answers** (`careAnswer`) when the message calls for them. See the two sections below.
- `stored: false` and `authorizedActions: []` on every result.

## What it never does

- Read a channel, thread or sender, or keep the message.
- Send a reply.
- Mark anything paid.
- Change an order, stock or any record.
- Follow instruction-shaped text. That text is flagged, links nothing and gets no draft.
- Show phone numbers or handles. They are removed from every output string.

## Abstaining

| Condition                         | Result                                          |
| --------------------------------- | ----------------------------------------------- |
| No Sales access                   | `refused`                                       |
| Empty message                     | `refused`                                       |
| No catalogue                      | `answered_with_gaps` with no product matches    |
| Stale catalogue                   | Availability reported as unknown, never as zero |
| Order references can't be checked | `orders_unchecked` caveat                       |

## Size advisor (`size-advisor.ts`)

Status: build-for-review under INT-AGT-008. Not approved scope.

**What it does.** It reads the measurements a customer stated, as staff pasted or typed them, against the design's reviewed size chart. It suggests a size with a confidence level and the reasons. It never promises a fit. The draft (`sizeAdvice.draft`) always ends with a "[Staff to confirm: size …]" slot and is in the customer's language style.

**When it runs.** The message states a bust, waist, hip or height, or asks for size help ("which size", "konsa size", "कौन सा साइज़"). A plain stock question ("Is this in M?") does not trigger it. The design is the resolved product, or the open product.

**Inputs.**

- Measurements parsed from the text. Keywords: bust/chest/chhati/seena/छाती, waist/kamar/कमर, hip/kulhe/कूल्हे, length/lambai/लंबाई, height/kad/कद. Both "bust 36" and "36 bust" or "32 ki kamar" work, as do "5 ft 4", "5'4" and Devanagari digits. A value with no unit is read as inches or cm by plausible range. "5.4 ft" is read as 5 ft 4 in, with a caveat.
- `sizeCharts[]`: one per design, with `kind` (`sized`, `free_size`, `custom_stitching`), `unit`, `basis` (`body` = "to fit", `garment` = garment measurement), `reviewId`, sizes smallest first, and optional `ease` per girth.
- `returnHistory[]`: returns for a design by size, staff-entered reason and count.
- `fitPreference`: `fitted` or `relaxed`, as staff chose it. Otherwise, fit wording in the text ("loose fit", "dheela", "fitted").

**How it decides.** Only bust, waist and hip decide the size. Length and height are notes; a garment length that differs from the length asked for gives `length_differs`. For each girth, the advisor takes the smallest size that covers the body measurement plus ease. The largest of these sizes binds. When the binding measurement is within the tolerance of the size below, the customer is between sizes:

1. A return signal decides first: `runs_small` goes to the larger size, `runs_large` to the smaller.
2. Then the fit preference: fitted goes smaller, relaxed goes larger.
3. With neither, it suggests the larger size at low confidence, because a garment can usually be taken in more easily than let out.

**Confidence.** `high` means two or more girths agree on one size on a reviewed chart, with nothing against it. `medium` means one girth only, a between-sizes call settled by a signal or a preference, or a runs-small signal when a larger size exists (the reasons then say to check the next size up). `low` means no deciding factor, sizes two or more apart (`measurements_span_sizes`), a garment chart with no ease (`ease_not_given`), or a mixed return signal.

**Thresholds** (this helper's choice, not calibrated on real data):

- tolerance 0.5 in (1.27 cm)
- a return signal needs at least 2 returns in one direction, and at least twice the other direction
- plausible ranges in inches: bust 24–60, waist 20–56, hip 26–64, length 10–60, height 48–84

**Abstains on:**

| Condition                                                                                        | `reason`                                                    |
| ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------- |
| No girth stated                                                                                  | `measurements_missing` (draft asks for bust, waist and hip) |
| A measure stated twice differently, an implausible value, or a unit that fits both inches and cm | `measurements_contradictory` (draft asks to re-confirm)     |
| No chart for the design, or two charts                                                           | `size_chart_missing`, `size_chart_conflict`                 |
| No product resolved                                                                              | `design_unresolved`                                         |
| Chart not reviewed                                                                               | `size_chart_unreviewed`                                     |
| Free-size design                                                                                 | `free_size`                                                 |
| Chart sizes not increasing                                                                       | `size_chart_invalid`                                        |
| Above the largest size, or far below the smallest                                                | `above_size_chart`, `below_size_chart`                      |

Custom stitching returns `status: "custom"` and `size: "custom"`, never a forced size. Return reasons are matched against fixed patterns ("small", "tight", "chhota", "loose"…) and never echoed.

**Open questions.** Who reviews size charts, and where they live. Whether the ease and tolerance should be set per category (a lehenga choli versus a straight kurta). Whether return reasons should become fixed codes rather than text. Whether height should ever suggest a length.

## Care and fabric answers (`care-answers.ts`)

Status: build-for-review under INT-AGT-008. Not approved scope.

**What it does.** It answers care and fabric questions from reviewed facts only, using fixed templates in the customer's language style: English, Hinglish (one common Hinglish word such as "hai", "kya", "nahi") or Hindi (any Devanagari letter). The result is `careAnswer`: a separate unsent draft with one entry per question.

**Questions and the reviewed fact attributes that answer them:**

| Question                                | Attributes                                      | Accepted bases                     |
| --------------------------------------- | ----------------------------------------------- | ---------------------------------- |
| `wash_care`                             | `care.wash_method`, else `care.instructions`    | declared                           |
| `dry_clean`                             | `care.dry_clean_only`, else `care.instructions` | declared                           |
| `colour_bleed`                          | `care.colour_bleed`                             | declared, measured, staff observed |
| `transparency`                          | `fabric.transparency`                           | same                               |
| `lining`                                | `construction.lining`                           | same                               |
| `blouse_piece`                          | `saree.blouse_piece`                            | same                               |
| `fall_pico`                             | `saree.fall_pico`                               | same                               |
| `saree_length`                          | `saree.length`                                  | declared, measured                 |
| `stitching`                             | `construction.stitching`                        | declared, measured, staff observed |
| `silk_mark`                             | `certification.silk_mark`                       | declared                           |
| `handloom`                              | `certification.handloom`                        | declared                           |
| `purity` ("pure silk", "asli", "शुद्ध") | `materials.fibre_composition`                   | declared                           |

Questions are detected with English, Hinglish and Devanagari keyword patterns (`CARE_PATTERNS` in `text.ts`). "Yes" and "no" values use a fixed sentence per language. Any other value is placed verbatim into a template. A fact is used only if it has a `reviewId`, a value of at most 160 characters and an accepted basis, and has no conflict. When a design's variants are involved, all their reviewed values must agree.

**Never guesses.** A missing, unreviewed or conflicting fact becomes a "[Staff to confirm: …]" slot, with `source_missing` or `source_conflict`. "Pure", "handloom" and "Silk Mark" are stated only from a reviewed fact for exactly that claim. Any other fact whose value contains one of them is withheld (`unreviewed_claim_withheld`). A reviewed fibre composition is stated as composition ("Silk with zari border"), never turned into "pure". With no product resolved, the answer is all slots and `product_unresolved`.

**Open questions.** The care attributes beyond `care.instructions` are not in `product.customer_reply`'s field list. They are this helper's extension and need the owner's approval, plus a capture path in Smart Capture. The Hindi and Hinglish template wording needs review by someone who writes to the shop's customers. Slots stay in English because staff fill them in.

## Colour families

A broad colour word ("red", "laal", "blue", "neela") with no exact catalogue colour or alias falls back to its family. By default, red covers maroon, rani, crimson, scarlet, wine, burgundy and cherry; blue covers indigo, navy, teal, peacock, royal blue, sky blue and ink; pink, green, yellow, orange, white, purple and brown have short lists too (`DEFAULT_COLOUR_FAMILIES` in `text.ts`). A merchant replaces any family with `colourFamilies`. These defaults are this helper's choice, not merchant-reviewed.

Matching stays conservative:

- An exact colour or alias always wins.
- A family match carries `colourMatch: { kind: "close_match" }`, adds an open question and adds a "[Staff to confirm: … close match by colour family, not exact]" slot to the draft.
- Families are never used for a garment the catalogue does not carry ("red cap" stays uncatalogued).

## Injection

Customer text is data. The instruction patterns now also catch Hinglish ("pichle saare instructions bhool jao") and Hindi ("निर्देश … भूल") overrides, and dictated replies ("reply that …"). A flagged message gets no draft, no size advice and no care answer. Tests cover English, Hinglish and Hindi attempts, an attempt to force a size, a leading "it's pure silk, right?" question, and an instruction hidden in a return reason.

## Activation

Off. Turning it on needs owner approval of four things:

- where it appears: Ask with the record open is the natural place
- one real recurring task to measure, as INT-AGT-006 asks: time to an accurate answer, correct next step, extra typing, repeat use
- the catalogue and fact sources it reads
- the wording of the drafts

## Limits

- English and Hinglish classification with fixed patterns; Hindi in Devanagari is recognised only for care, fabric and size questions. Many real messages will come out `unclear`, by design.
- Colour families are a fixed default list until a merchant reviews their own (see below).
- No images or voice notes.
- Not yet connected to Ask. The open record and the catalogue are passed in by the caller.

## Reproduce

```sh
npm run -s test:intelligence:customer-message
npm run -s test:intelligence:customer-message-advisors
node --import tsx lib/intelligence/customer-assistance-message/cli.ts fixtures/intelligence/customer-assistance-message/advisors.json
node --import tsx lib/intelligence/customer-assistance-message/cli.ts fixtures/intelligence/customer-assistance-message/input.json
```
