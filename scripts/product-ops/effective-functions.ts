/**
 * Effective-body snapshot of the consequential inventory functions, taken from a fresh install of the
 * whole application migration chain on a throwaway cluster. `--write` records; default verifies no drift.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { installChain } from "./chain";

export const SNAPSHOT_DIR = "docs/architecture/product-operations-generalization/effective-functions";
// Receiving, movements, reservations, sales, returns, transfers and production custody.
export const FUNCTIONS = [
  "transition_purchase_invoice", "commit_purchase_inward", "purchase_receive_remaining", "purchase_receiving_validate_variants",
  "apply_stock_delta", "guard_retail_piece", "guard_production_workspace_stock", "retail_stock_rows", "retail_stock_rows_v2",
  "commit_sale", "commit_sales_return", "sales_visit_command", "sales_visit_before_v2_finance", "sales_order_command",
  "sales_v2_fulfilment_command", "sales_v2_custody_command",
  "commit_godown_transfer", "commit_purchase_return", "commit_safe_purchase_return", "purchase_return_batch",
  "commit_job_issue", "commit_job_receive", "commit_production_receive_batch", "commit_production_workspace_v1",
];
const file = (sig: string) => `${SNAPSHOT_DIR}/${sig.replace(/\(.*$/, "")}${sig.includes("(") ? "__" + createHash("sha256").update(sig).digest("hex").slice(0, 8) : ""}.sql`;

export async function effectiveBodies(c: Awaited<ReturnType<typeof installChain>>) {
  const rows = (await c.client.query(
    `select p.oid::regprocedure::text sig, pg_get_functiondef(p.oid) def from pg_proc p
     where p.pronamespace='public'::regnamespace and p.proname = any($1) order by 1`, [FUNCTIONS])).rows as { sig: string; def: string }[];
  assert.deepEqual([...new Set(rows.map(r => r.sig.replace(/\(.*$/, "")))].sort(), [...FUNCTIONS].sort(), "every listed function is installed");
  return rows.map(r => ({ ...r, sha256: createHash("sha256").update(r.def).digest("hex"), path: file(r.sig) }));
}

async function main() {
  const c = await installChain("snapshot");
  try {
    const bodies = await effectiveBodies(c);
    const manifest = Object.fromEntries(bodies.map(b => [b.sig, { sha256: b.sha256, file: b.path.split("/").pop() }]));
    if (process.argv.includes("--write")) {
      mkdirSync(SNAPSHOT_DIR, { recursive: true });
      for (const b of bodies) writeFileSync(b.path, `-- Effective body from a fresh install of supabase/migrations (reference only, never applied).\n${b.def}\n`);
      writeFileSync(`${SNAPSHOT_DIR}/manifest.json`, JSON.stringify(manifest, null, 2) + "\n");
      console.log(`WROTE ${bodies.length} effective bodies`);
    } else {
      assert.ok(existsSync(`${SNAPSHOT_DIR}/manifest.json`), "snapshot missing; run with --write");
      assert.deepEqual(JSON.parse(readFileSync(`${SNAPSHOT_DIR}/manifest.json`, "utf8")), manifest, "effective bodies drifted from the committed snapshot");
      console.log(`PASS ${bodies.length} effective bodies match the committed snapshot`);
    }
  } finally { await c.stop(); }
}
if (process.argv[1]?.endsWith("effective-functions.ts")) void main().catch(e => { console.error(e); process.exitCode = 1; });
