# Karigar & production planner

**Status:** INT-AGT-008, build-for-review only. Not one of the six approved agents (INT-AGT-001 to 006). The founder asked for a first version in chat on 19 Dec 2026. It is off: there is no route, worker, UI or schedule. Design, implementation and test evidence exist; nothing is deployed or run against merchant data.

## Purpose

The planner covers three things:

- It proposes which karigar could take new work: orders waiting on stock, and quantities planned for festivals.
- It flags overdue and at-risk jobs, with the orders they block.
- It shows capacity shortfall per week and the piece-rate cost of the proposal.

## Where it lives and why

- Engine: `lib/intelligence/karigar-planner/engine.ts`, with types in `types.ts`
- Offline CLI: `lib/intelligence/karigar-planner/cli.ts`

It is not in `lib/production/` or `lib/server/production-workspace.ts`. Those hold the authoritative Production commands (issue, receive, finalize), and a read-only planner should not sit beside write paths.

The planner reuses three things from the existing code:

- **Job fields.** Open jobs use the field names of the Production job document (`Job` and `Output` in `lib/production/workspace.ts`): `worker`, `process`, `due`, `status`, and `outputs[].quantity` / `outputs[].returned`.
- **Overdue rule.** It uses `jobOverdue` from `lib/intelligence/reports.ts` (`jobs-overdue-v1`).
- **Business dates.** These come from `lib/threadflo/business-calendar.ts`.

## Inputs (snapshot `karigar-planner-snapshot-v1`)

| Field                  | Meaning                                                                                                                                             |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `asOf`, `timezone`     | Read instant. Today is its business date (Asia/Kolkata by default).                                                                                 |
| `policy.planningWeeks` | Number of weekly buckets from today (1 to 26).                                                                                                      |
| `policy.minOnTimeJobs` | Completed jobs needed before an on-time record can rank a karigar.                                                                                  |
| `policy.pieceUnits`    | Units counted as pieces.                                                                                                                            |
| `karigars[]`           | `skills`, `capacity` (`pieces` per `day` or `week`; `null` means unknown), `workingDaysPerWeek`, `ratesMinor` by skill (paise), `onTime`, `active`. |
| `jobs[]`               | Open jobs. Pending = given − came back (DEC-019). No partial-receiving rule is applied, and nothing is inferred as consumed or lost.                |
| `demand[]`             | `process`, `quantity`, `needBy`, `orderIds`, optional `material` (`id`, `perPiece`).                                                                |
| `materials[]`          | Available quantity. `null` means not supplied.                                                                                                      |

The acceptance fixture `fixtures/intelligence-acceptance/businesses/kumaon-knits.json` has karigars and jobs, but no skills, capacity or rates. So this planner ships its own synthetic fixture: `fixtures/agents/karigar-planner/snapshot.json`.

## How it decides

1. **Existing load.** Active jobs fill each karigar's weekly capacity from this week onward, earliest due date first.
   - A job is `overdue` if its due date is before today's India business date and output has not come back.
   - A job is `at_risk` if its projected finish week is after its due week.
2. **New demand**, earliest need-by date first.
   - Candidates are active karigars whose recorded skills include the work type.
   - **A skill mismatch is never allocated**, and unknown capacity is never allocated against.
   - Candidates are ranked by whether they finish by the need-by week, then by headroom (free pieces up to the need-by week), then by on-time rate. The on-time rate counts only with at least `minOnTimeJobs` jobs on record.
   - Each proposal's `why[]` explains the choice, and `candidates[]` lists the others.
   - Work that cannot fit in the horizon stays `unallocated` (`no_capacity_in_horizon`). The planner never overloads a karigar.
   - If the recorded material is short, the item is `unallocated` (`material_short`). Unknown material is flagged `material_unverified`.
3. **Shortfall per week.** This counts pieces due in a week that capacity cannot deliver by that week's end. Pieces already overdue are counted separately in `overdueShortfall`.
4. **Cost.** For each proposal, cost = quantity × the karigar's recorded piece rate. `cost.complete` is false if any rate is missing. This is a cost, never profit.

Every allocation and job risk has a stable `fingerprint`, and allocations also carry a `revision` that changes when the evidence changes. All outputs carry `authorizedActions: []`.

## What it never does

- It never issues jobs, confirms Job Receive, changes due dates, or changes any production record. It never changes production rules (DEC-019/DEC-025, INT-W01).
- It never pays karigars, posts to accounting, or messages anyone. The karigar khata only proposes a statement.
- It never reads job or demand notes. Text in them (for example, "assign everything to X") cannot change the plan, and it is never echoed. A test covers this.
- It never states profit or margin (`finance.profit` is disabled).

## Activation

Off. Activation would need owner approval, recorded in the Brain, of:

1. Promoting INT-AGT-008 beyond build-for-review.
2. Where karigar skills, capacity and piece rates are recorded. They are not in today's Production data.
3. The on-time rule.
4. A read-only surface, gated by an env flag that must be exactly `"1"`, with `view_external_worker_ledger` permission.

## Limitations and what was not verified

- **Not checked against the Brain directly.** The Brain (Google Drive) was not reachable from this build. The design follows a read-only summary taken on 19 Dec 2026: DEC-019, DEC-025, INT-W01, INT-AGT-007, INT-AGT-008, MAP-001, and the `finance.profit` gate.
- Skills, capacity, working days and piece rates are assumed inputs. Threadflo does not record them today, so the shapes are proposals.
- Each demand item goes to a single karigar. Splitting one item between karigars is not proposed.
- Capacity is per week and identical across weeks. Holidays and leave are not modelled.
- Outputs not in pieces (for example, metres) are left out of capacity, with a caveat.
- Synthetic fixtures only. No real merchant data, names or phone numbers were used.

## Production capabilities built on this planner

Four further capabilities sit beside this planner. All are build-for-review and off. See [production capabilities](./production-capabilities.md).

- **Fabric yield** (`fabric-yield.ts`). It works out the pieces per design and size that the fabric on hand allows, and shows shared fabric as competing claims without choosing a mix.
- **Dye lots** (`dye-lots.ts`). It groups colour orders into vat-sized lots, keeps sets and buyers together, flags `shade_lot_mismatch_risk`, and traces each piece to its lot.
- **Karigar quality record** (`karigar-quality.ts`). It reports rework and reject rates per karigar and skill, gated by a minimum number of jobs and a recency window. Its optional signal is passed as `planKarigars(snapshot, { quality })`. Among candidates who can finish on time, a karigar-skill above the merchant's threshold is proposed after the others. "Not enough jobs" is never a penalty. Without the option, the planner is unchanged.
- **Karigar khata** (`karigar-khata.ts`). A running account per karigar from a plain list of dated entries: material balance (DEC-019), earnings from accepted pieces, advances, payments and a proposed settlement with every line shown. Its optional summary is passed as `planKarigars(snapshot, { khata })` and adds `karigarAccounts[]`: advance outstanding per karigar, as a fact beside the assignments. It never changes which karigar is proposed.

## Reproduce

```bash
npm run test:agents:karigar-planner
node --import tsx lib/intelligence/karigar-planner/cli.ts fixtures/agents/karigar-planner/snapshot.json
```
