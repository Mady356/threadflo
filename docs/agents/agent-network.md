# Agent network: handoffs, abstention explainer, morning summary

Status: **build-for-review** under INT-AGT-008. The owner asked for these on 20 Dec 2026. They are not among the six approved agents and are not accepted scope. Everything here is off by default. It is fed synthetic fixtures only and has no screen, no sending and no scheduling.

Code: `lib/intelligence/agent-network/`. Fixtures: `fixtures/agents/agent-network/`. Tests: `npm run -s test:agents:agent-network`, which runs three `node:test` files under `scripts/agents/agent-network-*.test.ts`. The suite is also listed in `scripts/ci/fast-checks.mjs` as `agent-network`.

All three modules are pure, deterministic TypeScript:

- They never write, send, publish or call the network.
- Every result carries `authorizedActions: []`.
- Strings are sorted by code unit, never with `localeCompare`. Money is integer paise, formatted with Indian grouping and without locale APIs. Dates are ISO strings.
- The modules import nothing from the other agent branches. Those agents' result shapes are described as plain-data adapters in `fixtures/agents/agent-network/adapters.json`.

## 21. Agent-to-agent handoffs (`handoffs.ts`)

**What it does.** One agent can notice something that another agent owns. It emits a `HandoffInput`, and `routeHandoffs` turns valid inputs into `Handoff` proposals for the **receiving agent's review queue** (`<agent>.review`). No agent acts on another agent's handoff automatically. Each handoff has:

- `autoApply: false` and `authorizedActions: []`;
- a review slot that only a person can fill.

**Contract.** A handoff has these fields:

- from agent, to agent and kind;
- a subject: `product`, `variant`, `order`, `buyer`, `karigar`, `pincode` or `connection`;
- evidence refs, given as record ids;
- a reason and a proposed next step, both owned by the route registry rather than the sender;
- a fingerprint, which is stable per route and subject;
- a revision, which changes when the evidence or the source cases change;
- a count, sources, first and last seen times, and an expiry;
- `untrusted` quoted text;
- `review`.

`connection` was added to the requested subject kinds because the `tally_offline` route needs it. PIN codes must be six digits and cannot start with 0. Subject ids and evidence ids must be ids: prose is rejected.

**Route registry** (`HANDOFF_ROUTES`). A route that is not listed is rejected. Adding a route is a reviewed code change. The priority and TTL values are this module's choice, not calibrated on real data.

| From → to | Kind | Subjects | Priority | TTL |
| --- | --- | --- | --- | --- |
| returns-insight → listing-studio | `photo_misleads_colour` | product, variant | routine | 21 d |
| returns-insight → listing-studio | `size_chart_suspect` | product, variant | routine | 21 d |
| order-operations → advertising | `exclude_pincode_high_rto` | pincode | routine | 30 d |
| festive-planner → karigar-planner | `festival_quantity` | product, variant | today | 14 d |
| festive-planner → advertising | `promotable_window` | product, variant | routine | 14 d |
| product-stock → dead-stock-rescue | `slow_mover` | product, variant | routine | 30 d |
| cash-reconciliation → buyer-followup | `overdue_receivable` | buyer | today | 7 d |
| connection-health → books-posting | `tally_offline` | connection | routine (INT-W01) | 7 d |
| customer-assistance → order-operations | `staff_flagged_issue` | order | today | 3 d |
| listing-studio → product-stock | `variant_mapping_missing` | variant | routine | 21 d |
| karigar-planner → festive-planner | `capacity_short_for_event` | product, variant, karigar | today | 14 d |

The last two routes go beyond the requested list. `variant_mapping_missing` keeps INT-CORE-002 visible: one Shopify variant maps to one verified variant, and variants are never pooled. `capacity_short_for_event` is the natural reply to `festival_quantity`, and it is the route that exercises cycle detection.

**Router rules.**

- **Rejected inputs.** An input is rejected with a code for any of these reasons:
  - an unknown agent or route;
  - a self-loop;
  - a subject kind the route doesn't allow, or an invalid subject;
  - no evidence, or invalid evidence refs;
  - a missing source fingerprint or revision;
  - invalid dates;
  - it has already expired.

  Expiry is capped at the route's TTL, whatever the sender asks for.
- **Exact repeats are dropped.** An exact repeat has the same route, subject, source case and source revision. It is counted in `duplicatesDropped`, but its quoted text is still kept.
- **Repeats from different source cases are collapsed.** They become one handoff with `count` = the number of distinct source cases and the union of their evidence. A newer revision of the same source case replaces the older one; it does not count twice. Pass the open handoffs from an earlier run as `open`, and repeats increment those handoffs instead of creating new ones.
- **Cycle detection.** This works per subject over the routed edges, in arrival order (createdAt, then input index). The handoff that closes a cycle (A→B→A, or longer) gets the status `held_cycle` and is listed in `cycles` with its path. Earlier edges stay pending.
- **Receiver not built.** Handoffs to an agent marked `not_built` (`dead-stock-rescue`) get the status `parked_receiver_not_built`. They are not dropped, and they cannot be accepted.
- **Review.** `reviewHandoff` records a `human.review@1` decision, the same contract used in `docs/architecture/provider-normalizers/06-reconciliation-scenarios.md`. The decision needs:
  - an actor and a time;
  - a verdict;
  - the revision the reviewer saw. A stale revision is refused, as is a review after expiry.

  Acceptance means only that the receiving agent may use the handoff as an input on its next run. It authorises nothing.

**Untrusted text.** Merchant, customer, supplier or staff text travels only in `quotes`. Each quote is handled as follows:

- Control characters and line breaks are collapsed.
- The text is capped at 280 characters.
- Instruction-like patterns are flagged (`instruction:*`). The flags are shown to the reviewer only.
- It is kept as at most five quotes per handoff, in sorted order.

Quoted text never changes the route, kind, subject, status, reason, next step or actions. The injection test feeds a customer quote that tries to re-route the handoff to books-posting, set `authorizedActions` and auto-approve. It checks that none of that happens and that the text is flagged.

**Abstains on.** Anything not in the registry, and every malformed input. Each one is rejected with a reason code; nothing is guessed.

## 22. Abstention explainer (`abstention-explainer.ts`)

**What it does.** `CATALOGUE` maps caveat and abstention codes to four things:

- a plain explanation for the owner;
- what data or decision would fix the gap;
- who can provide it: owner, staff, accountant or integration;
- the effort involved: small, medium or large.

Codes that share a fix share an ask key. For example, `tally_not_running`, `bridge_offline` and `target_not_running` all map to `tally_offline`. That ask is marked `notUrgent`, per INT-W01.

`explain(code, source?)` also matches a code by its family prefix. For example, `permission:sales_access_required` matches `permission`.

`aggregateDataAsks(inputs)` produces the ranked "data asks" list. Asks are ranked by:

1. distinct answers blocked (most first);
2. agents affected (most first);
3. effort (smallest first);
4. urgency (not-urgent asks after urgent ones);
5. key.

If an input carries a `source` label (for example `source_missing@Shiprocket`), that source gets its own ask.

**Inputs.** `{ agent, answer, code, source?, subject? }`. Use `extractAbstentions(adapter, result)` to build these from an agent's result. The adapter is plain data: path rules such as `{ each: "plans[]", code: "quantity.reason", answer: "fingerprint" }`. `adapters.json` has one adapter for each of the eight branches' agents.

**Unknown codes.** An unknown code gets a generic explanation and ask key `unknown:<code>`, and it is listed in `unmapped` for the catalogue backlog. It is never dropped and never treated as "no problem". Codes that are findings rather than abstentions are listed in `NOT_ABSTENTION`. In those cases the agent did answer, for example `rate_mismatch` or `out_of_stock`. Such codes are ignored and counted in `ignoredFindings`.

**Where the codes came from.** On 20 Dec 2026 I read every `lib/**/*.ts` file that each of the following branches changes against `origin/main` (via `git show origin/<branch>:<file>`). I collected the code unions and `code:` literals for caveats, abstentions, gaps, holds, reasons and findings.

- `returns-costing-agents`
- `listing-studio-agent`
- `festive-karigar-planners`
- `wholesale-catalogue-buyer-followup`
- `gst-compliance-agent`
- `merchant-onboarding-agent`
- `connection-health-books-posting-agents`
- `customer-inbox-agent`

The list, with file and type for each code, is in `fixtures/agents/agent-network/scanned-codes.json`. Coverage:

- 195 distinct codes were scanned.
- 127 are explained in the catalogue.
- 68 are classed as findings or states.
- 0 are unmapped. A test enforces this, so a new code added to the scan fails the test until it is classified.
- The catalogue has 132 entries, including the house generics `source_missing`, `source_stale`, `source_conflict`, `permission`, `insufficient_history`, `unverified`, `insufficient_evidence`, `snapshot_invalid` and `unknown`. These collapse into 91 asks.

**Not covered by the scan.** Several agents write caveats as prose rather than codes:

- returns-insight
- costing-pricing
- merchant-onboarding
- connection-health
- books-posting
- buyer-followup
- wholesale-catalogue
- listing-studio
- gst-compliance

Their prose caveats cannot be mapped. If they should feed the data-asks list, those agents would need to emit codes. Examples are buyer-followup's "No permission to read customer receivables." and books-posting's "company/organisation pin status unknown".

All wording in the catalogue is this module's choice and has not been reviewed by the owner.

## 23. Morning summary (`morning-summary.ts`)

**What it does.** `buildMorningSummary(input, options)` builds one short digest. It returns structured JSON plus a plain-text rendering. It only builds the digest: it does not send or schedule it, and there is no screen.

**Inputs** (generic shape):

- `proposals[]` (`DigestProposal`), each with:
  - agent, fingerprint, topic, one-line title, subject and severity;
  - optional due date and amount in paise;
  - optional `notUrgent`.
- `handoffs[]`: the router's output.
- `abstentions[]`: explainer inputs.
- `numbers`:
  - `cashExpectedTodayPaise`, where `null` means unknown;
  - `receivables[]`, where `null` means not readable.

**Sections** always appear in this order:

1. **Needs your decision today**
   - Decision proposals that are due today or earlier, or that have severity blocking or high.
   - Pending handoffs on `today` routes.
   - The rest are counted in a note ("N other decisions not due today").
   - `notUrgent` items never appear here. An offline Tally queue is one example (INT-W01).
2. **Money**
   - Cash expected today. An unknown value is printed as "unknown", never as ₹0.
   - Total overdue receivables.
   - Overdue receivables per buyer, largest first.
3. **Orders at risk**
4. **Production and festival deadlines**
5. **Listings ready for review**
6. **Data asks** (from 22), in explainer rank order. Not-urgent asks are prefixed "(not urgent)".

Routine pending handoffs are counted in one closing line. `info` proposals are dropped and counted.

**Severity ordering** within a section:

1. severity: blocking > high > medium > low;
2. due date, earliest first (undated last);
3. amount, largest first (unknown last);
4. agent;
5. fingerprint.

Blocking items are prefixed `BLOCKING:`.

**Dedupe.** Items are deduplicated by fingerprint across the whole digest. Within a section they are also deduplicated by subject: the most severe line is kept, and the other agents are merged into `agents`.

**Length limits.** These are this module's choice:

- `maxItemsPerSection`: 5 (range 1–10).
- `maxLines`: 25 item lines across the whole digest (range 6–60).
- `maxLineChars`: 120 (range 60–200).

Headings and "… and N more" lines don't count toward `maxLines`. The `[kind:id]` reference at the end of a line is never truncated. Titles are sanitised, so an injected line break cannot forge a heading or an extra line.

**Language.** `language: "en+hi"` adds Hindi section headings and a Hindi title. Item lines stay in English. A native speaker has not reviewed the Hindi headings.

## Open questions for the owner

1. Should the `dead-stock-rescue` agent exist? Until it does, `slow_mover` handoffs are parked.
2. Is `today` the right priority for `festival_quantity`, `overdue_receivable`, `staff_flagged_issue` and `capacity_short_for_event`? The TTLs (3–30 days) are also uncalibrated.
3. Should a held cycle surface in the morning summary? At the moment it appears only in the router output.
4. Should the agents that write prose caveats emit codes, so their gaps reach the data-asks list?
5. The catalogue wording and the effort and provider assignments need owner review. The Hindi headings need a native speaker's review.
6. What should the morning summary's real inputs be? It needs a cash-expected figure and receivables. It also needs proposal adapters for each agent, mapping that agent's results onto `DigestProposal` topics; only the generic shape exists today.
