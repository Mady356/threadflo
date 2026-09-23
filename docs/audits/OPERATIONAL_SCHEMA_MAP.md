# Operational schema map (UI entities ↔ Postgres)

Source of truth target: Supabase/Postgres (migrations 001–014).
Current Worker/Owner UI still hydrates from `satvaseekr_os_local_data_v1` and may dual-write when `NEXT_PUBLIC_OPERATIONAL_BACKEND=supabase`.

Compatibility: apply `014_operational_schema_compat.sql` after 012/013 so `inventory_units` / sale / return / RLS match server mutations (see `docs/audits/SATVASEEKR_STAGING_REPORT.md`).

## Tenancy bridge

| Auth layer (007) | Operational layer (004+) |
|---|---|
| `businesses.id` | `business_groups.id` (preferred same UUID) + `business_groups.auth_business_id` |
| `user_profiles.business_id` | membership via `current_business_group_ids()` |

Provisioning (`lib/server/auth.ts`) creates matching `business_groups` row.

## Entity mapping

| UI / os-types | Postgres table | Notes |
|---|---|---|
| BusinessGroup | business_groups | `is_demo` from 012 |
| CompanyEntity | company_entities | `business_group_id` |
| ExternalParty (supplier/customer/karigar) | external_parties | Keep party_type distinct |
| Product / Product Passport | products | status enums differ slightly |
| ProductVersion | (UI-heavy; limited SQL) | Prefer activity/events until dedicated table expansion |
| ItemMaster | (UI / derived) | Not fully mirrored in 004 — track as follow-up |
| PurchaseEntry | purchase_entries | unique confirmed supplier+invoice (012) |
| PurchaseLineItem | purchase_line_items | |
| InventoryUnit | inventory_units | UI `transferred` ↔ SQL `in_transit` |
| InventoryMovement | inventory_movements | |
| InventoryLocation | inventory_locations | |
| ProductionJob | production_jobs | |
| JobIssueSlip | job_issue_slips (005) | |
| JobReceiveRecord | job_receive_records (005) | |
| SaleEntry | sale_entries | |
| SaleLineItem | sale_line_items | |
| PurchaseReturn | purchase_returns (005) | |
| SalesReturn | (partial) | movements + accounting; dedicated table gap |
| AccountingTransaction | accounting_transactions | outbox separate in 008 |
| CustomerPassport | customers + interactions | UI passport richer than SQL |
| OperationalEvent / Activity | activity_log / raw_data_events | |

## Server mutation surface

`POST /api/operational/mutate` operations:

- godown_transfer
- sale
- purchase_inward
- job_issue
- job_receive
- purchase_return
- sales_return

Idempotency: `operational_idempotency_keys`
Stock concurrency: `apply_stock_delta` RPC (row locks)

## Gaps (tracked)

1. Full ProductVersion / ItemMaster tables as first-class SQL.
2. Dedicated sales_returns table parity with os-types (currently synthesized from accounting/movements).
3. Apply migration **015** on staging to permanently fix `apply_stock_delta` full-unit moves (app workarounds in place).
4. Authenticated Playwright browser lifecycle + cross-device Owner refresh (HTTP lifecycle already green).
5. Making OSStore a thinner read cache (partially done via hydrate-after-commit).
