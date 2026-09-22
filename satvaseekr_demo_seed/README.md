# Satvaseekr synthetic demo dataset

A **fictional, self-contained demo business** for testing the Worker OS and Owner Workspace as of **22 September 2026**. None of these figures describe the real Palki business. Do not connect these records to a live accounting organization or export them as genuine financial records.

## Contents

- `satvaseekr_synthetic_demo.json`: normalized, schema-neutral fixture with entity IDs, source transactions, stock movements, optional demo chats and an expected analytics manifest.
- `demo_manifest.json`: generated record counts and expected Owner metrics, for test assertions.
- `generate_demo_data.py`: repeatable generator using a fixed random seed.
- `validate_demo_data.py`: dependency-free data consistency checks.
- `CODEX_IMPORT_PROMPT.md`: ready-to-paste instructions to safely load the fixture into the existing application.

## What it exercises

- Item Master, distinct supplier item codes and internal product codes, and a corresponding Product Passport for every stocked item.
- Four internal locations; purchase suppliers and external workers are **separate entity roles**.
- Purchases, transfers, issued work, received work (including partial receives), sales/POS, physical purchase returns and sales returns.
- Ageing stock, category and supplier filters, open/overdue jobs, items with external workers, customer spending and reporting drilldowns.
- Synthetic customer requests, two Ask Satvaseekr projects and five sample chat threads. The latter contain sample **user prompts**, not fabricated AI answers.

The sample has varied dates, quantities, rates, locations and product attributes. It is intentionally large enough to make the Owner pages nonempty without requiring thousands of records.

## Critical import rules

1. **Never import into a real merchant tenant.** Create a clearly labelled synthetic test organization with `is_demo=true`, and verify business/tenant access before every insert. Assign the final real database UUID to all rows during import as your schema requires; the `DEMO-*` IDs are fixture keys, not necessarily database UUIDs.
2. Review the real repository/schema first. The fixture is **not** a ready-to-run SQL migration. Map each field to your actual tables and respect existing constraints and RLS.
3. **Only one source of stock changes.** Prefer replaying finalized purchase/transfer/job/sale/return records through existing domain services in event-date order, so the application itself generates stock movements. Alternatively, use a controlled demo-only data import transaction to insert source records and their matching `inventory_movements`. **Never do both**, and never insert `inventory_snapshot` on top of movement-generated stock if your app computes stock from the ledger.
4. Owner KPIs must be computed by the real application. `demo_manifest.json` is an expected-result test oracle, not production dashboard content. Suppress unsupported insights instead of filling blanks with pretend data.
5. No demo entries may sync to Zoho Books, Tally, payment services, WhatsApp, email, or other external real accounts. Stub/mock these integrations in the demo organization.
6. The sample has fixed dates. When testing on a later calendar date, either set your demo analytics clock to **2026-09-22** or shift every transaction date consistently (including expected report metrics).
7. Real invoice OCR and product vision need actual uploaded sample documents/images; the `purchase_entries` fixture represents validated finalized purchases, **not** OCR successes.
8. Use `python validate_demo_data.py` to check this source fixture before adapting/importing it. Then assert that your app's calculated metrics match `demo_manifest.json` after import.

## Local sanity checks

```bash
python generate_demo_data.py
python validate_demo_data.py
```

A successful dry run checks source linkage, job balances, no negative stock during chronological movement replay, reconciliation with the inventory snapshots, and agreement with expected Owner metrics.
