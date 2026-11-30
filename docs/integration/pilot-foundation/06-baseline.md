# Baseline and ownership

Recommended common baseline: `integration/threadflo-pilot-foundation` at the tip of this handoff.

Executable code checkpoint: `81db5b7f26bb5606eca7697f95aba1a4388f0dff`.

Parent for the pull request: `integration/threadflo-unified-v3` (`b38dd7b25c2feb1cca88357579468a9069381047`). Do not merge this to `main`. Do not deploy it, apply it to a hosted database, or point it at merchant data.

Subsequent work should branch from this line. Branching again from #57, #58, or #59 recreates the divergence this candidate closes: those branches do not contain canonical `e2cf9cf4` or Connect `d6a0ac22`.

## What this agent owns

Branch consolidation and the regression record in this directory. No new merchant workflow was added.

## What stays with the workstream owners

| Owner | Still theirs |
| --- | --- |
| Agent 1 | A documented, repeatable seed if a collector session must emit the historical observation count on an empty Connect database. Live collection remains unauthorized. |
| Agent 2 | Whether the registry and the captured-fixture pin should move from `647ff7a7` to the Connect tip now on this branch. |
| Agent 3 | P01 and P02 stay proposed. Installing them into `supabase/migrations` needs that workstream's approval. |
| Agent 4 | The vision protocol SQL draft stays proposed. Saree phase 2–7 was not re-run in a browser. |
| Agent 5 | Normalizer semantics and golden figures. This branch only adapted the worker and the acceptance assertions to contract 1.1.0. |

## Preserved on purpose

Approved V3 application behavior, Bridge desktop, research provider infrastructure, Connect migration 020, canonical contract 1.1.0, Connect envelope 1.2, digital invoice extraction, product and inventory proposals, category-independent vision protocols, provider normalizers and report interfaces, and the historical tests, fixtures, and acceptance files.
