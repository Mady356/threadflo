# Communication Lab (experimental, founder-only)

> Status (7 Dec 2026): synthetic foundation only. No WhatsApp account connected, no provider contacted, nothing deployed, no subscription, no external AI.

| Deliverable | Where |
|---|---|
| 1. Periskope feasibility and authorization report, questions for Periskope | [01-periskope-feasibility.md](01-periskope-feasibility.md) |
| 2. Independent connector comparison | [02-connector-comparison.md](02-connector-comparison.md) |
| 3–4. Architecture, canonical data model, privacy and infrastructure | [03-architecture.md](03-architecture.md) |
| 5. Provider interface and simulated providers | `lib/communication-lab/types.ts`, `providers/simulated.ts` |
| 6. Founder-only lab | `/internal/communication-lab` (`app/internal/communication-lab/page.tsx`) |
| 7–8. Intelligence experiment, reliability suite | [04-intelligence-and-reliability.md](04-intelligence-and-reliability.md), `scripts/communication-lab-tests.ts` |
| 9. Cost and scalability model | [05-cost-model.md](05-cost-model.md) |
| 10–12. Risks, approvals, recommendation, proposed Brain entries | [06-risks-approvals-next.md](06-risks-approvals-next.md) |

## Run

```bash
npm run test:communication-lab
```

Lab page: set `THREADFLO_COMMUNICATION_LAB=1` and sign in as a user listed in `THREADFLO_OPERATOR_USER_IDS`. Everyone else gets a 404. The page rebuilds synthetic data on every load and stores nothing.

## Isolation and removal

- No migration, no table, no merchant navigation, no outbound path.
- The only edits to existing files are one route allowance in `components/threadflo/Shell.tsx` (next to `/internal/ops`) and one npm script.
- To remove: delete `lib/communication-lab/`, `app/internal/communication-lab/`, `scripts/communication-lab-tests.ts`, this folder, and those two lines.
