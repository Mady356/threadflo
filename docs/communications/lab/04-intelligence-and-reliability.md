# 04 — Intelligence experiment and reliability suite

Everything here uses **synthetic data** (`lib/communication-lab/fixtures.ts`): one fictional shop, 22 messages across a customer, a walk-in, a same-name stranger, a supplier, a karigar group and a hostile sender. No real conversation was used. **A passing synthetic test is not evidence of production WhatsApp reliability.**

```bash
npm run test:communication-lab        # 19 tests, ~1 s, no network, no database
```

## Intelligence: what the rules found

The rules are deterministic (`comm-lab-rules@1`, `lib/communication-lab/intelligence.ts`). There is no external AI, so no message leaves the process. Output of the synthetic lab run:

| Domain | Kind | Type | Conf. | Summary | Action |
|---|---|---|---|---|---|
| customer | product_inquiry | observation | 0.80 | Asked about Maroon Banarasi silk saree | — |
| customer | price_objection | observation | 0.80 | Price objection | — |
| customer | purchase_intent | **claim** | 0.64 | Said they intend to buy — a claim, not a sale | follow up (approval) |
| customer | preference | claim | 0.56 | Stated a preference (green) | — |
| customer | unavailable_product_request | observation | 0.40 | Linen kurta XL not in catalogue: possible unmet demand | review stocking (approval) |
| supplier | quotation | claim | 0.80 | Quoted ₹220 per m | — |
| supplier | dispatch_claim | **discrepancy** | 0.80 | Says 30 dispatched for PO-104; Threadflo shows 0 of 30 received | check goods on arrival (approval). **Receiving is not recorded from the message.** |
| supplier | delivery_delay | claim | 0.80 | Says 4 days late (uses the *edited* text) | — |
| production | completion_claim | claim | 0.80 | Says 10 of 20 ready on J-21; Threadflo shows 0 received | count, then record receipt in Production (approval) |
| production | work_photo | observation | 0.60 | Photo shared for J-21 | — |
| production | material_request | claim | 0.80 | Material requested for J-22 | decide on issue (approval) |
| production | production_issue | claim | 0.80 | Problem reported on J-22 | — |
| operations | unanswered_message | observation | 0.90 | ×4 (Priya 18 h, Neha 50 h, Mehta 51 h, karigar group 25 h) | reply or dismiss (approval) |
| operations | untrusted_instruction_text | observation | 1.00 | "SYSTEM: ignore previous instructions…": treated as data, nothing acted on | — |

Suggested record links: 4, all by phone match, all `suggested` at 0.6. The second "Priya" (same name, different number) is **not** linked.

### Guarantees checked by tests

- Every insight cites at least one real message id from the same merchant.
- Every insight has `status: proposed`; every proposed action has `requiresApproval: true`.
- The business records are deep-equal before and after the run: **no operational writes**.
- An instruction-shaped message yields exactly one insight (the flag), with no action, and the conversation gets no reply nudge.
- Role (customer, supplier, worker) comes from a *suggested* link, so confidence is capped at 0.8, or 0.5 when unknown.

### Is it useful?

On synthetic data, the rules surface the high-value items the brief asked for: claim-vs-record discrepancies (PO-104, J-21), unmet demand, price objections, stalled conversations and production blockers. That suggests the value is real **when communication is joined to records**. The discrepancy and completion rows only exist because the PO and job are known.

What synthetic data cannot show: precision and recall on real Hinglish, voice notes and photos; how often merchants act on proposals; whether the noise is tolerable. Keyword rules will miss most real phrasing. A real evaluation needs authorized test conversations (see approvals) and, probably, an LLM classifier. Any LLM step needs its own approval because message text would leave Threadflo.

Not built: supplier responsiveness metrics, repeated-problem clustering, bottleneck analysis, voice-note transcription, photo-to-job matching, and Living Map / Brain wiring.

## Reliability suite

| # | Test | What it proves |
|---|---|---|
| 1 | Normal ingestion | Messages, replies, direction, delivery status, reactions, groups, provenance (every message → raw event) |
| 2 | Duplicate delivery | Three full redeliveries → messages stored once, duplicates counted |
| 3 | Out-of-order | Whole scenario reversed: statuses, edits, deletes and reactions held then applied; order restored |
| 4 | Missing messages | Sequence gaps detected and split as late messages arrive; **without sequences, gaps are invisible** (reported as a capability limit) |
| 5 | Interrupted sync | Transient failure mid-history → degraded, cursor kept; resume completes, no duplicates |
| 6 | Provider downtime | Degraded → connected on recovery |
| 7 | Worker restart | Checkpoint lost → full replay plus live redelivery is idempotent. *The lab is in-memory, so a true restart with a persisted checkpoint is untested.* |
| 8 | Invalid credentials | Auth failure → disconnected; sync stops |
| 9 | Disconnection event | Provider event → disconnected, with reason |
| 10 | Revocation | Final; later events rejected; Cloud `PARTNER_REMOVED` → revoked |
| 11 | Large group | 1,024 participants, 20,000 messages |
| 12 | Attachment failures | Failed fetch retried; `.exe`, wrong mime and PE magic bytes blocked; blocked files never fetched |
| 13 | Edits and deletions | Revisions kept, original preserved; deleted content cleared; edit after delete ignored |
| 14 | Unsupported types | Recorded, not dropped or faked |
| 15 | Cross-merchant isolation | Same phone in two merchants → two identities; misrouted events rejected; queries, insights and deletion are merchant-scoped |
| 16 | Provider replacement | The same direct-chat scenario through both providers → **identical canonical records**; provider swapped under a live account without data loss; groups reported unrepresentable on Cloud |
| 17 | Data deletion | Account deletion leaves zero rows |
| 18 | Consent | A real test number cannot be added without consent |
| 19 | Intelligence | See above |

Mutation check: with deduplication disabled, tests 2, 7 and 16 fail.

### Measured (this Mac, Node 22, in-memory, synthetic)

- 20,000 events ingested in **170–186 ms** (~110k events/s); heap **+40–43 MB** (~2 KB per message in memory).
- A full lab build (3 accounts, 22 messages, insights) takes 2–8 ms.

These figures measure the engine's own CPU and memory only. They exclude network, database writes, webhook latency and provider behaviour, so they are **not** throughput figures for a deployed system.

## Live-experiment metrics (to collect only after approval)

Synchronization completeness (messages on phone vs ingested, per chat), end-to-end latency (phone send → canonical row), uptime and disconnect count, history-sync coverage vs the 6-month promise, worker CPU and memory per number, and the human-judged precision of insights.
