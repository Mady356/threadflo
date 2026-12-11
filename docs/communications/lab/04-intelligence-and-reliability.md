# 04 — Intelligence experiment and reliability suite

Everything here uses **synthetic data** (`lib/communication-lab/fixtures.ts`): one fictional shop, 27 messages across a customer, three walk-ins, a same-name stranger, a supplier, a karigar group and a hostile sender. No real conversation was used. **A passing synthetic test is not evidence of production WhatsApp reliability.**

```bash
npm run test:communication-lab        # 36 tests, ~1 s, no network, no database
```

## Intelligence: what the rules found

The rules are deterministic (`comm-lab-rules@1`, `lib/communication-lab/intelligence.ts`). There is no external AI, so no message leaves the process. Output of the synthetic lab run:

| Domain | Kind | Type | Conf. | Summary | Action |
|---|---|---|---|---|---|
| customer | product_inquiry | observation | 0.80 | Asked about Maroon Banarasi silk saree | — |
| customer | price_objection | observation | 0.80 | Price objection | — |
| customer | purchase_intent | **claim** | 0.64 | Said they intend to buy — a claim, not a sale | follow up (approval) |
| customer | preference | claim | 0.56 | Stated a preference (green) | — |
| customer | unresolved_product_inquiry | observation | 0.40 | ×4: the cap and visor questions (Neha, Rohan, Kiran ×2) had no catalogue match. Threadflo could not tell which product, which is **not** evidence the shop lacks it | — |
| customer | unmet_demand | observation | 0.60 | ×2. Rohan asked for the blue cap and the shop *quoted* his question in replying "not available". Kiran asked for the blue cap, then the red visor, and the shop replied "The red visor is not available." without quoting; this is attributed to the visor only. Each cites the inquiry and the reply, and says how they were matched: Rohan's "The shop replied directly to this question."; Kiran's "Matched by wording: this is the only pending question that mentions “red” or “visor”." An unavailable item is **not** a lost sale | review stocking (approval) |
| customer | availability_unconfirmed | observation | 0.60 | ×2: Kiran's blue cap and Neha's "this cap in blue". No shop reply was attributed to either question, so whether it was available is unknown. Shown as "Availability unconfirmed"; never counted as unmet demand | — |
| supplier | quotation | claim | 0.80 | Quoted ₹220 per m | — |
| supplier | dispatch_claim | **claim** | 0.80 | Supplier reports 30 dispatched. Threadflo shows 0 of 30 received. Dispatch and receipt are separate events, and both are true while goods are in transit, so this is neither a discrepancy nor overdue | check goods on arrival (approval). **Receiving is not recorded from the message.** |
| supplier | delivery_delay | claim | 0.80 | Says 4 days late (uses the *edited* text) | — |
| production | completion_claim | claim | 0.80 | Says 10 of 20 ready on J-21; Threadflo shows 0 received | count, then record receipt in Production (approval) |
| production | work_photo | observation | 0.60 | Photo shared for J-21 | — |
| production | material_request | claim | 0.80 | Material requested for J-22 | decide on issue (approval) |
| production | production_issue | claim | 0.80 | Problem reported on J-22 | — |
| operations | unanswered_message | observation | 0.90 | ×3 (Priya 18 h, Neha 50 h, karigar group 25 h) | reply or dismiss (approval) |
| operations | unanswered_message | observation | 0.40 | Mehta 51 h, labelled "possibly". That account's history has an unreadable event, and the gap may hold a reply | — |
| operations | untrusted_instruction_text | observation | 1.00 | "SYSTEM: ignore previous instructions…": treated as data, nothing acted on | — |

Suggested record links: 4, all by phone match, all `suggested` at 0.6. The second "Priya" (same name, different number) is **not** linked.

### Guarantees checked by tests

- Every insight cites at least one real message id from the same merchant.
- Every insight has `status: proposed`; every proposed action has `requiresApproval: true`.
- The business records are deep-equal before and after the run: **no operational writes**.
- An instruction-shaped message yields exactly one insight (the flag), with no action, and the conversation gets no reply nudge.
- Role (customer, supplier, worker) comes from a *suggested* link, so confidence is capped at 0.8, or 0.5 when unknown.
- A supplier's dispatch statement is always a `claim`. No rule emits a `discrepancy` or "overdue" from dispatch versus receipt alone.
- Unmet demand needs the shop's own "not available" reply. A product inquiry with no catalogue match is `unresolved_product_inquiry` and is never counted as unmet demand. An inquiry no shop reply was attributed to becomes `availability_unconfirmed`: unknown, not out of stock. Each `unmet_demand` and `availability_unconfirmed` row carries a `basis` sentence from the rule that produced it.
- The reply is attributed to an inquiry by an explicit quote (resolved within the same provider). A reply that carries a quote reference Threadflo cannot resolve is attributed to nothing: wording is never used to override a quote. A reply with no quote reference at all counts only when its wording shares an item word, with filler words such as "the", "sorry" and "available" excluded, with exactly **one** pending inquiry. "Sorry, unavailable" while two inquiries are pending is attributed to neither (both then show as availability unconfirmed). An inquiry stays open until an attributed reply says whether the item is available: "not available" makes it unmet demand, "yes" or "in stock" closes it, and an acknowledgement such as "Let me check." leaves it open for a later reply. The rule is deterministic and uses no product names or fixture ids.
- The conversation view resolves a quoted reply only within its own conversation and provider connection, and shows the original's sender and a short excerpt. A quote that does not resolve, points into another conversation or provider, or points at a deleted message shows "Original message unavailable." and no text.
- When a conversation has a sequence gap, or its account has an unresolved history issue, "unanswered" is labelled as possible (0.4) and carries no proposed action.

### Is it useful?

On synthetic data, the rules surface the high-value items the brief asked for: claims set beside records (PO-104 dispatch against receipt, J-21 ready against received), evidenced unmet demand, price objections, stalled conversations and production blockers. That suggests the value is real **when communication is joined to records**. The dispatch and completion rows only say something useful because the PO and job are known, and they stay claims until a person checks the goods.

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
| 16 | Provider replacement | The same direct-chat scenario through both providers → **identical canonical records**; provider swapped under a live account without data loss, with the new provider delivering only post-switch messages (a bare message id is not evidence that two providers mean the same message); groups reported unrepresentable on Cloud |
| 17 | Data deletion | Account deletion leaves zero rows |
| 18 | Consent | A real test number cannot be added without consent |
| 19 | Intelligence | See above |
| 20 | Revoked before media fetch | Queued attachments for a revoked account → **zero** provider calls |
| 21 | Revoked during media fetch | A controllable promise holds the download while the account is revoked; the result is discarded (`discarded`), never `stored`, and no further fetches run |
| 22 | Malformed history event | The last page holds a valid message, a malformed event and an unsupported sticker → `complete: false`, cursor kept at the last safe page, `historyIssue` recorded and shown in the lab. `rejected` and `unsupported` stay distinct. A corrected retry completes without duplicating messages, and "unanswered" is uncertain until it does |
| 23 | Provider switch continuity | Inbound via linked device, switch to Cloud, shop reply in the same chat → same canonical conversation, order c1→c2, each message keeps its own provider in provenance, the reply clears "unanswered" |
| 24 | Ambiguous continuity | Two earlier chats share the number → the new chat stays separate and lists both in `possibleSameAs`; a same-name, different-number chat never merges |
| 25 | Provider-local message ids | A (linked device) and B (Cloud) both use message id `m1` on one account → two messages in separate conversations, and B's edit reaches only B. This holds whether the edit arrives before or after B's message. Replays from either provider are `duplicate` |
| 26 | Stockout attribution | Blue cap + red visor pending: "The red visor is not available." → one observation (visor + reply), cap unresolved; "Sorry, unavailable" → none; the same reply quoting the cap → the cap only |
| 27 | Stale history sync | A linked-device fetch is held by a controlled promise while the account switches to Cloud (one message waiting). Released with an empty final page, and separately with an auth failure → the old sync reports `complete: false`; the new connection's cursor, `historyIssue` and `connected` state are unchanged. Cloud then fetches its own page once, stores the message once with Cloud provenance and completes |
| 28 | Local-first revocation | After a switch, with a Cloud history fetch in flight, `revoke` is called and Cloud's cleanup is held → the account is already `revoked`; ingestion through Cloud and through the retained linked provider is rejected, no media is fetched, no new history fetch starts, the in-flight page is discarded, and the linked provider has already been asked. Cloud's cleanup then fails → linked `succeeded`, Cloud `pending`, still revoked. A second `revoke` asks Cloud only → both `succeeded` |
| 29 | Stale health check | The linked-device health check is held while the account switches to Cloud, and Cloud's own check reports `connected — Simulated provider healthy`. The old check is then released returning `revoked`, and separately throwing an auth error → the replacement keeps that state and reason and still ingests a new message with Cloud provenance. Control: an auth error from the current connection still sets `disconnected` |

Mutation check: with deduplication disabled, tests 2, 7 and 16 fail. Tests 19–24 were written first and failed against `b45652f3`: an attachment fetched after revocation, `complete: true` despite a rejected event, the reply split into a second conversation, no exposed ambiguous match, PO-104 labelled `discrepancy`, and both cap inquiries counted as unmet demand. Tests 25–26 failed against `c2b42af2`: B's message reported `applied` but was not stored (1 message, not 2), and A's text became B's edit in either order; the unquoted visor reply was also attributed to the cap (`[q1,r]` and `[q2,r]`). Tests 27–28 failed against `c27b9421`: the stale empty page marked Cloud complete, so Cloud made zero fetches and its message was never stored; a stale auth failure set the new connection to `disconnected`; during a held cleanup the account was still `connected` and accepted ingestion; the failed cleanup made `revoke` throw with the account still `connected`; and the retained linked provider was never asked. Test 29 failed against `fb6fb16f`: the late `revoked` result turned the replacement into `revoked — Old linked device logged out`, and the late auth error turned it into `disconnected`. Test 30 checks that every insight row names its conversation and that same-named conversations get distinct labels; before `conversationLabels` the page had no conversation column, and the two "Do you have the blue cap?" rows (Kiran, Rohan) were identical. Tests 31–33 were written first and failed against `cd531419`: no insight carried a match reason, Kiran's unanswered cap question produced no unresolved row, and there was no quote resolver (so nothing guaranteed that an unresolved, cross-conversation, cross-provider or deleted quote shows no text). Test 34 pins PO-104's wording and claim type and passed before and after. Tests 35–36 failed against `1c0f0b84`: a quoted "Let me check." closed the question, so it showed neither as unconfirmed nor, after a later quoted "not available", as unmet demand. A "not available" reply quoting a message Threadflo never received was matched to the open question by wording, and counted as a stockout.

### Measured (this Mac, Node 22, in-memory, synthetic)

- 20,000 events ingested in **170–186 ms** (~110k events/s); heap **+40–43 MB** (~2 KB per message in memory).
- A full lab build (3 accounts, 22 messages, insights) takes 2–8 ms.

These figures measure the engine's own CPU and memory only. They exclude network, database writes, webhook latency and provider behaviour, so they are **not** throughput figures for a deployed system.

## Live-experiment metrics (to collect only after approval)

Synchronization completeness (messages on phone vs ingested, per chat), end-to-end latency (phone send → canonical row), uptime and disconnect count, history-sync coverage vs the 6-month promise, worker CPU and memory per number, and the human-judged precision of insights.
