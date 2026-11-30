# 09 — Migration proposals

Draft: [sql/001_vision_protocols.draft.sql](sql/001_vision_protocols.draft.sql). **Not** in `supabase/migrations`. Needs founder approval and a migration number from the migration coordinator before it enters the shared chain. Not applied to any hosted project.

## What it does

| Step | Detail |
|---|---|
| New tables | `vision_protocols` (id, category, product attribute schema id, status), `vision_protocol_versions` (immutable JSON document + sha256 per version), `vision_protocol_vocabulary` (protocol, kind `view`/`region`, value, required, introduced_in) |
| Seed | `saree-v1` with exactly the legacy views and regions; `cap-v0` as provisional |
| Function | `vision_protocol_allows(protocol, kind, value)` |
| Drop | Only the three legacy vocabulary CHECKs: `vision_capture_sessions.protocol = 'saree-v1'`, `vision_capture_session_assets.view_role in (…)`, `region_type in (…)` on 106 and 107. Located by definition, so generated names do not matter |
| Replace with | FK `vision_capture_sessions.protocol → vision_protocols`; a trigger validating `view_role` / `region_type` against the session's protocol on insert and on update of the value or session |
| Invariants | Protocol frozen once a session has assets; vocabulary append-only (update/delete refused); RLS read-only for `authenticated`, nothing for `anon` |

Error codes stay `invalid_view` (already used by the RPC) and `invalid_region`.

## Verification (throwaway cluster)

`npm run test:vision:category:sql` creates a temporary Postgres 17 cluster in the OS temp directory, builds stub tables using the **exact column lines copied from migrations 105, 106 and 107**, inserts saree data under the legacy constraints, applies the draft, and checks:

1. Legacy schema refuses a cap session (baseline).
2. Historical saree rows remain and remain valid.
3. `saree-v1` stays the default and accepts exactly the five views and four regions; cap values and case variants are refused.
4. A cap session accepts cap views/regions and refuses saree ones.
5. An unknown protocol is refused.
6. Moving an asset to another protocol's session re-validates.
7. Protocol is frozen once assets exist.
8. Vocabulary is append-only; adding a new value works.
9. `anon` has no read access.
10. The draft is re-runnable.

The cluster is deleted afterwards. The full 105–117 chain was not applied: it depends on `businesses`, `capture_assets` and other tables. A full-chain run belongs on the disposable Supabase project, after approval.

## Deliberately left for later, separate changes

| Item | Why not now |
|---|---|
| View list inside `attach_vision_capture_asset` and whole-layout logic in the coverage review RPC (105) | Replacing an RPC needs its effective body snapshotted first. Until then the RPC keeps refusing non-saree views, so cap sessions cannot be populated through the app: the change is inert for caps and identical for sarees |
| 113 `attribute_key in ('motif.family','pattern.family')` | Promotion vocabulary; widening it needs Agent 3's cap attribute schema and a reviewed promotion flow |
| 001 `component_type` | Clothing profile components, product side (Agent 3) |
| Generic `vision_product_images` table for `ProductImageRecord` | Depends on Agent 5's canonical product-image relationship and Agent 1's evidence store; proposed shape is in 06 |
| Protocol document rows | Inserted by deployment from `lib/vision/category` with a sha256, so the database and application agree on the same bytes |
