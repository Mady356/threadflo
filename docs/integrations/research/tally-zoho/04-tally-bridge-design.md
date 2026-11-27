# 04 Tally host-side Bridge integration design

```
research worker ──(ctx.local: 3 read task kinds)──▶ TallyBridgeResearchClient (lib/research/hosts/tally-bridge-client.ts)
                                                     │ 1. parse + allowlist task fields
                                                     │ 2. fence: tenant.operational_business_id = Bridge connection business,
                                                     │           provider tally, device id, company GUID, status connected
                                                     │ 3. plan = shopPlan(row, query)  ← existing Bridge Export builder
                                                     │    assert get_shop_data · pull · TALLYREQUEST Export · expectedCompanyGuid
                                                     ▼
                                              BridgeReadChannel (interface)
                                                     │ enqueueRead(plan, idempotencyKey) / jobStatus(jobId) / describeConnection
                                                     ▼
                                    [production: Bridge-owned read-only API]   [tests: SyntheticBridgeChannel]
                                                     ▼
                                     paired Bridge device ─ company-GUID probe ─▶ TallyPrime :9000 (Export only)
                                                     │ raw XML reply
                                                     ▼
                         parseShopReply + validateShopPage  ← existing bounded parser (2 MB, no DTD, ≤10k objects, range/type checks)
```

## Guarantees

| Requirement | How it is met | Test |
|---|---|---|
| Approved read-only task kinds | `tally.company_info`, `tally.read_summary`, `tally.read_collection`. No other kind, no XML field, no operation names. | TZ05 |
| No arbitrary XML endpoint | XML is produced only by `shopRequest`. Every plan is asserted to be `get_shop_data`/pull/Export, pinned to the company GUID. | TZ05 |
| Stable pending cursors, `positionKey` idempotency | The adapter submits with `positionKey:<dataset>:<window>`. The client derives a sha256 job key from (ERP connection, key, query), and the channel dedupes by key. Pending positions live in `import_runs.pending_cursor`. | TZ04 |
| Identity fencing | The business comes from the host (research tenant), never from the adapter. Device and company GUID are checked against Bridge's record for every task. The device re-probes the open company before sending. | TZ03 |
| Complete native nested allocations | The existing FETCH lists include `ALLLEDGERENTRIES.*`, `ALLINVENTORYENTRIES.*` and `LEDGERENTRIES.*`, giving batch, bill, accounting and cost-centre allocations. | TZ02 |
| Bounded retrieval | MasterID windows ≤ 500 (adapter page size), halved on an oversized reply down to one object; bills and batches read per parent; replies ≤ 2 MB and ≤ 10k objects. | TZ06 |
| Recovery after interruption | Pending runs release the worker; lease expiry and resume are handled by the shared engine; job keys are idempotent. | TZ04 |
| Source change and incomplete scans | A before/after summary (count, max MasterID, sum of AlterIDs) changing means `hasMore`, so the run is partial. A count below the provider total gives `count_mismatch`. | TZ07 |
| No posting queues | The client only calls `shopPlan` (an operation that already exists and is read-only). No accounting operation is reachable. | TZ05, TZ14 |
| No direct operational writes | The research worker writes only the research database. Bridge is reached only through the channel interface. | TZ14 |

## Production `BridgeReadChannel`: NOT implemented here, and it needs the Bridge owner's agreement

The proposal is the smallest change to Bridge:

1. **Server endpoint** `POST /api/bridge/research/reads` and `GET /api/bridge/research/reads/{id}`. These are machine-authenticated with a research-worker service credential, never browser sessions. Inputs are `{erpConnectionId, deviceId, idempotencyKey, plan}`. Bridge **revalidates** that the plan equals `shopPlan(connection, query)` for an allowlisted query, rather than trusting the plan. The read joins the device's existing job queue as a `get_shop_data` pull job, deduplicated by `idempotencyKey`. The raw reply is returned once, and the job is retained for 24 h.
2. **No new device code.** Devices already execute `get_shop_data` with the company-GUID probe.
3. **No posting queue involvement and no operational table writes** except Bridge's own job row, which Bridge owns. The research worker never writes Bridge tables.
4. **Scheduling.** Research reads run at the lowest priority behind print and financial jobs. This mirrors how shop import runs after the poll response.
5. **Regression coverage.** The existing `test:bridge` suites, plus new tests: unknown-plan refusal, cross-business refusal, idempotent replay, and print/financial job delivery unaffected.

Until this exists, `tally.bridge` connects only with the synthetic channel. The live gate is in [07](07-onboarding-live-checklist.md).

## Relationship to the existing operational shop import

The research client **reuses, unchanged**, `shopRequest`, `shopPlan`, `parseShopReply`, `validateShopPage` and the device's company probe. It does **not** use `bridge_shop_runs`, `bridge_shop_tasks`, snapshot approval, master linking or any operational write. Shop-import behaviour is unchanged, and `test:bridge` still passes.
