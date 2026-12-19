# 07 Account plans, permissions, onboarding and the live-research checklist

## Verified facts versus assumptions

| Item | Status | Basis |
|---|---|---|
| Zoho Books API needs `organization_id` on every call | DO | API introduction |
| Rate limits: 100/min per org; daily 1,000 (Free) to 10,000 (Premium and above); concurrency 5/10 | DO | API introduction |
| READ scopes per module exist (`ZohoBooks.<module>.READ`) | DO | OAuth page |
| Items, locations and currencies are covered by `ZohoBooks.settings.READ` | **Assumption** (UC) | Module list has no `items` module |
| The token response reports granted scopes | **Assumption** (UC) | Not stated in the docs read |
| `GET /invoices/{id}?accept=pdf` returns the invoice PDF | **Assumption** (UC) | Bulk PDF documented; single form not confirmed |
| Per-location stock on items requires locations or inventory tracking to be enabled | **Assumption** (UC) | Field documented on items; the enabling condition is not |
| Tally HTTP server, port 9000, Export envelope | DO | TallyPrime XML integration page |
| Bridge Export builder reads the listed collections from a real TallyPrime | Accepted live for operational shop import 2026-10-24; **not LV for research** | Repository acceptance record |

**Live verified (LV): 0.**

## Merchant onboarding (when separately authorized)

### Tally

1. The merchant has a paired, connected Bridge device and an ERP connection with the company GUID pinned (existing Bridge onboarding).
2. The research tenant is created with the merchant's consent reference, and its `operational_business_id` is set to the merchant's business.
3. A researcher with `manage` connects `tally.bridge` with `erp_connection_id`, `device_id`, `company_guid` and `as_of`. No Tally password is stored.
4. TallyPrime is open with the company loaded while reads run. Reads queue behind print and financial jobs.

### Zoho Books

1. Threadflo registers a **separate research OAuth client** (`ZOHO_RESEARCH_CLIENT_ID`/`_SECRET`) with the research callback URL, with multi-data-centre access as needed. It must not reuse the accounting client.
2. The merchant chooses the data centre adapter (e.g. "Zoho Books (India)"), consents to the READ scopes, and grants **one organization** per connection.
3. Check the plan's daily API limit before a historical scan. Large histories may need several days, or range reads.

## Live research checklist (all must be true before the first real connection)

- [ ] Worker-only credential isolation merged (Agent 1; foundation doc 15).
- [ ] Production `BridgeReadChannel` agreed and built by the Bridge owner, with its regression suite ([04](04-tally-bridge-design.md)).
- [ ] Research Zoho OAuth client registered; secret stored only in worker configuration.
- [ ] Separately authorized research database environment provisioned (foundation doc 10).
- [ ] Written merchant consent recorded on the research tenant, with a retention date.
- [ ] Explicit authorization from the business owner for the specific test company or organization (this task is **not** that authorization).
- [ ] First run on a merchant-provided **test** company or organization, to confirm every UC item above. Update statuses to LV only for what was actually observed.
- [ ] Researcher grants issued per merchant, with `sensitive` and `export` scopes withheld unless required.
