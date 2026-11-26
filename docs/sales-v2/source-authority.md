# Sales authority reconciliation — 23 November 2026

The owner explicitly replaced the inaccessible Notion HQ reference with the
[Threadflo Brain Drive folder](https://drive.google.com/drive/folders/1NqpIEpXmxCy8uOgOKPeg2iU_Ayv3xMIr).
Folder metadata and its complete direct-child listing were read through the
connected account. The folder contains 15 native documents; it is not a code or
deployment approval. No Brain document was edited.

## Latest explicit owner packaging decision — 24 November 2026

The owner approved inclusion of exactly two generated static instances of the
existing Manrope font: receipt Regular400 and SemiBold600. This supersedes the
handoff's general no-font-binary rule only for these two files. Existing UI fonts
and typography remain unchanged; no new font download, commit, push or deployment
is authorized by this packaging answer. Provenance, hashes, regeneration commands
and the adjacent OFL attribution are in
`public/fonts/threadflo/RECEIPT-FONTS.md`.

## Sources actually read

| Native document | Relevant scope read |
| --- | --- |
| [00 Start Here](https://docs.google.com/document/d/1YJcXg9jdMko023ch7i19knzE3bJD23Fq41-rgWt_Q7c/edit) | Complete index, authority/status rules, current BRG decisions and source routing |
| [04 Sales & Customer Transactions](https://docs.google.com/document/d/1JUIxTyB2wHtlZmhG5Mnxyf-WdNZrUlEOT__Cok9VvKw/edit) | Current BRG-001–007, DF-093–110 Sales updates, consolidated D01–40, B01–13, S01–12, T01–32 and audit map; historical repeated questionnaire is not promoted over these rules |
| [02 Shared Rules, Masters & Naming](https://docs.google.com/document/d/19FIUkMFuN2y0FOR-TzpngBT32x4XIzwqEfjL9VaPNKM/edit) | Current shared rules/glossary and BRG identity, source-master and opening-balance rules |
| [05 Design & Prototypes](https://docs.google.com/document/d/1iyxBWNRUtF9bVpktm8pXYoR1QExt-XhxChqpmfhITZQ/edit) | Current source/identity dependencies and relevant Sales design history; no claim that every historical design-log paragraph was reviewed |
| [08 Decisions & Lessons](https://docs.google.com/document/d/1BdZkSM-xQZrUFpFvNwiVzhQPin08TTl4g0dyTlxqffo/edit) | BRG-001–007 accepted identity, pricing, history and reconciliation decisions |

Read revisions are retained in the connected-document session, not copied as
raw private Brain contents into the repository. The source remains the live
native document; this is a scoped implementation reconciliation, not a Brain
rewrite or legal certification.

## Superseding Manage Advance approval — 24 November 2026

The owner's latest explicit instruction approves the complete new Manage Advance
workflow beginning at [ADV01 `2761:13788`](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=2761-13788).
This **supersedes the earlier instruction to leave the advance ledger unchanged**
while its settlement design was missing. The29 approved frames are inventoried
in `manage-advance-source.json`; they extend the396-frame historical inventory
to425 references (415 merchant-facing,10 reviewer utilities). Their inclusion
does not itself certify implementation or parity.

Use the existing operational order-advance destination and compact shared sheets;
do not add a source-receipt chooser or another navigation destination. Refunds
may be recorded as due or as actually paid. Transfers may fund another eligible
Sales Order of the same customer and entity. Transfers are neither another cash
receipt nor a store-credit grant. Preserve the original receipts, per-source
allocation trace, authorization, reviewed revisions, atomic posting and original
operation recovery. Exact current evidence belongs to the state matrix and test
report, not this approval record.

The owner also approved **unpaid invoice balance first** for a partly paid
physical return. Only the excess is refundable/creditable. This supersedes the
earlier unresolved allocation gate, not the original immutable invoice or full
physical-return/tax record. It does not approve a new mixed-unpaid Exchange
settlement design or automatic payout.

## Precedence and consequences

On 25 November the owner explicitly instructed **C01 for all linked Production
Order details**. C01 `2774:6085` supersedes Sales F33 `2471:9974` and O38
`2464:15759` only as saved-order details. The approved six-screen Edit / Request
Change contract applies; original issued identities, quantities, worker and
instructions remain locked. Separate planning/creation screens, O29's rejected
overflow and the unresolved additional-advance entry are not newly authorized.
See [the actual C01 entry proof](production-c01-entry-2026-11-25.md).

Latest explicit owner instructions remain first, as the Brain index itself
requires. The supplied strict Sales V2 contract and consolidated Figma
`2556:13781` supersede older Sales V1 illustrations only within their stated
scope. The Drive documents do not record the newer 396-state V2 consolidation;
their absence is not a reason to restore rejected V1 screens.

| Earlier Brain wording | Applicable current behavior |
| --- | --- |
| D04/D23 shared-only barcode and D25 unconditional FIFO | BRG-001–003 explicitly supersede this for identified pieces. Keep exact label/receipt lineage; legacy aggregate quantities must not be invented as historical individual pieces. |
| D11 named customer on every SI | The later explicit V2 contract permits anonymous paid retail. Identified customer remains mandatory for committed SOs and customer credit. |
| D12 demographics and DF-098 paid-on-finalize exploration | DF-099/108 restore explicit actual payment facts and contact-only ordinary checkout. No inferred demographics or automatic Cash receipt. |
| D13 no SO reservation | Saving an SO still reserves nothing. V2's separate, explicit reservation command is not an SO-save side effect. |
| D19/S05 default multi-item SO plan and mandatory Yes/No prompt | Later V2 requires explicit per-line 6+4 planning, multi-SO 2+3 batches and separately recorded work. Keep source revisions and already-issued Job Issues. |
| D21 no Purchase-to-SO/PRD link | An independent actual Purchase receipt can later supply an eligible item matched to an SO line. No PO is automatically generated or linked by SO save, and matching never adds stock or creates a duplicate Production receipt. |
| D35 unconditional available restock | Later owner decision and V2 contract require owner approval before damaged/unsaleable held goods become available. Normal saleable returns are not all forced through QC. |
| D37/B07 successive price correction and physical return | Current owner rule is only units kept. Forward file16 now implements the retained-quantity/paise/tax basis, independently verified with native PostgreSQL and actual local HTTP for returns before/after corrections, original SI immutability and exact replay. Mixed partially paid return allocation remains a separate unresolved gate; this is not an unanswered product question. |
| D40 Share primary after issue | Retail/service issued views use Share. V2 I04/I06 deliberately use Record payment for an outstanding invoice/ledger, with Share retained contextually. Viewing or sharing still creates no receipt. |
| Historical In progress/Completed invoice toggle | DF-108 and V2 agree: issued invoices belong under More, not a third Sales tab or draft/completed toggle. The remaining legacy history UI is still an open implementation item. |

BRG-004–007 also require source-faithful imported history, separately verified
opening obligations and future linked collections without replaying historical
stock or cash. Existing Bridge behavior must be verified against those sources;
the native Sales V2 fixture tests do **not** establish historical-import,
real-Tally/Zoho, government-document or production acceptance. DF-110's statutory
requirements are validation gates, not authority to guess a classification,
claim compliance or send documents to a government portal.

No change to main, hosted Supabase, Figma, Drive or deployment is authorized by
the source-folder substitution. Existing owner refusal of an invented Order
actions overflow remains in force.

## Latest owner search decisions — 24 November continuation

For a single matching invoice, **Open invoice** is primary and **Clear search**
remains secondary. This supersedes N20 `2488:15733`'s primary Clear search.
For an empty search, use Section 7 T09's simple **No matching invoices** message;
the bordered explanatory cards in N21 `2488:15762` and I39 `2476:9753` are
superseded. These explicit replies resolve conflicting reference states, not
permission to alter filtering, invoice sources or financial commands. Search,
clear, filter and Back remain read-only.
