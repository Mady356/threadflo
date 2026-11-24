# Production security closeout: fresh metadata review

**P0 OPEN.** The candidate has not been applied. This is a metadata inspection, not production behavior verification or a compromise investigation.

The production identity was checked with `get_project` before either query: project/ref `hedaspnaeqwekzdeuukd`, database host `db.hedaspnaeqwekzdeuukd.supabase.co`, organization `bvhyiifenkluotaupqax`, region `ap-southeast-1`, status `ACTIVE_HEALTHY`, managed release `17.6.1.127`. SQL reports PostgreSQL `17.6`, database/current user/session user `postgres`. The first query's database timestamp is `2026-11-24T08:05:26.880935+00:00`.

The executable read-only query is [production-closeout-readonly.sql](production-closeout-readonly.sql); its [parsed result](evidence/production-closeout-catalog.json), [complete response](evidence/production-closeout-response.json), and [identity response](evidence/production-closeout-identity.json) are retained. No application table was queried, no privileged application function was invoked, and no hosted DDL/DML or privilege/default change was made.

| Target | Fresh observed metadata |
| --- | --- |
| Exact stock signature | `public.apply_stock_delta(uuid,uuid,uuid,numeric,text[],text,uuid,text,text,numeric)` |
| Stock owner / execution mode / path | `postgres` / `SECURITY DEFINER` / `search_path=public` |
| Stock body MD5 | `c7fa1b6127200d495808b6e7fb565331` |
| Full stock definition MD5 | `28f09885289d5b0957194864e65163ee` |
| Stock effective EXECUTE | PUBLIC false; anon **true**; authenticated **true**; service_role true |
| `stock_by_location_view` | postgres-owned view; options null; definition MD5 `96dba379109448c9c8d76c558f3e2ad8` |
| `product_current_status_view` | postgres-owned view; options null; definition MD5 `78d73e5d8e8f99862a648cb457482c52` |
| Both views' effective SELECT | PUBLIC false; anon/authenticated **true** at table and effective column level; service_role true |
| Explicit view column ACLs | Null on all seven stock-location and ten product-status columns; effective column SELECT currently follows table grants |
| Candidate history version `20261124064921` | **Absent**; no version collision observed |
| Recorded history | 16 submissions, `20261119065257` through `20261119065544`; original names, statement counts and joined-statement MD5 values match prior evidence |

PUBLIC denial alone does not close the exposure: both client roles have explicit stock/view grants. The fresh snapshot includes all 30 roles and 21 membership edges, with PostgreSQL 17 membership inheritance/set/admin options. Client roles have no superuser/BYPASSRLS flag; service_role has BYPASSRLS. The candidate's effective privilege assertions catch any remaining inherited client access and abort its transaction.

The separate stable [operator catalog query](security-closeout-catalog.sql) was read after another project-identity check. Its exact [baseline](evidence/production-closeout-operator-baseline.json), [identity proof](evidence/production-closeout-operator-identity.json), and [raw response](evidence/production-closeout-operator-response.json) are inputs for owner review of the proposed operator procedure. They retain 236 public functions, 233 other public relations, both target views, 79 public/Storage policies, roles/membership, 24 default-ACL entries, extensions and migration-history metadata. They contain no business-row samples or credentials. MD5 is used to compare PostgreSQL definition text with the earlier catalog; SHA-256 of saved evidence and the candidate is recorded in the closeout manifest.

The [drift comparison](evidence/production-closeout-drift-comparison.json) found zero differences for the prior target function subset/two views, all 236 public function bodies/modes/owners/configs/ACLs, all 79 policies, all 24 creator defaults, all 30 role attributes, all 21 previously captured membership relationships, and all 16 historical submissions. New inheritance/set-option fields are preserved for review; the older snapshot did not capture those fields. This comparison does not establish row equality or absence of unrelated target data drift.

The seven stock-wrapper names resolve to eight current overloads; including `commit_production_workspace` gives nine entries. Every captured wrapper has client EXECUTE false and service EXECUTE true. Their bodies, owners, security modes, paths and ACLs match the earlier catalog. Existing auth-bound membership/RLS helpers retain client access. Runtime caller success still requires the separate disposable tests and, after separate authorization, normal operational verification.

History schema is owned by postgres with implicit owner privileges. Its columns are `version text NOT NULL`, `statements text[]`, `name text`, `created_by text`, `idempotency_key text`, `rollback text[]`; constraints are the version primary key and a unique idempotency key. The observed executor can SELECT and INSERT. The proposed tool must record only the candidate version in the same transaction as its unchanged SQL body; this observation does not authorize inserting it.

The future-default change is intentionally limited: global postgres-created function PUBLIC EXECUTE is removed, and explicit public-schema client defaults for functions/tables/sequences are removed. Existing objects are unchanged. Explicit postgres-owned `storage` schema defaults still grant clients access, and supabase_admin-owned defaults remain unchanged. Platform review is needed before claiming all schemas or creators are hardened. Intended future client APIs must use explicit reviewed grants; existing deployment processes must not assume newly created functions inherit client EXECUTE. See the [independent SQL review](INDEPENDENT_SQL_CLOSEOUT_REVIEW.md).

Fresh staging identity is again `INACTIVE` for `zfxfdnwidxkwbznmnwoy`; [identity evidence](evidence/staging-closeout-identity.json). It was not started or modified. No backup/PITR restore point, backup verifier, restore operator, deployment operator or change window has been verified. Those remain blocking prerequisites in the [operator runbook](PRODUCTION_SECURITY_OPERATOR_RUNBOOK.md).
