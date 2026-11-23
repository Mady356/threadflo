import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { STUB_GRANTS, STUB_SCHEMA, id, migrationSql, seedReference } from "./vision-motif-identity-fixture.mjs";

// PGlite has one connection, so overlapping transactions need a real server. This starts a throwaway cluster and deletes it afterwards.
if (spawnSync("initdb", ["--version"]).status !== 0) {
  console.log("BLOCKED overlapping-transaction test: initdb is not on PATH");
  process.exit(2);
}
const dir = mkdtempSync(join(tmpdir(), "threadflo-phase4-pg-"));
const port = String(55000 + Math.floor(Math.random() * 900));
// macOS Postgres refuses to start without a valid locale in the environment.
const env = { ...process.env, LC_ALL: "C" };
try {
  execFileSync("initdb", ["-D", join(dir, "data"), "-U", "postgres", "-A", "trust", "--no-sync"], { stdio: "ignore", env });
  execFileSync("pg_ctl", ["-D", join(dir, "data"), "-o", `-p ${port} -c listen_addresses=127.0.0.1 -c unix_socket_directories=''`, "-l", join(dir, "log"), "-w", "start"], { stdio: "ignore", env });
} catch (error) {
  rmSync(dir, { recursive: true, force: true });
  console.log(`BLOCKED overlapping-transaction test: a throwaway Postgres cluster could not start (${error.message.split("\n")[0]})`);
  process.exit(2);
}
const connect = async () => { const client = new pg.Client({ host: "127.0.0.1", port: Number(port), user: "postgres", database: "postgres" }); await client.connect(); return client; };

const business = id(1);
const manager = id(10);
const purchaser = id(11);
const entity = id(20);
const refs = { seed: id(70), first: id(71), second: id(72) };
const settled = promise => Promise.race([promise.then(() => "done", () => "done"), new Promise(resolve => setTimeout(() => resolve("waiting"), 400))]);

let revoker;
let reviewer;
try {
  const admin = await connect();
  await admin.query(`create extension if not exists pgcrypto; create role anon; create role authenticated; create role service_role bypassrls; ${STUB_SCHEMA}`);
  for (const sql of await migrationSql()) await admin.query(sql);
  let base = 1000;
  for (const ref of Object.values(refs)) { await seedReference((sql, params) => admin.query(sql, params), { ref, base, business, entity, owner: purchaser }); base += 10; }
  await admin.query(STUB_GRANTS);
  await admin.end();

  revoker = await connect();
  reviewer = await connect();
  await revoker.query("set role service_role");
  await reviewer.query("set role service_role");
  let key = 0;
  const decide = (client, action, input) => client.query("select public.decide_motif_identity($1,$2,'manager',$3,$4,$5,$6::jsonb) as row", [business, manager, entity, `concurrency-key-${++key}`, action, JSON.stringify(input)]).then(result => result.rows[0].row);
  const current = async referenceId => (await reviewer.query("select state, rationale from vision_motif_identity_associations where reference_id=$1 and superseded_at is null", [referenceId])).rows;

  const Y = (await decide(reviewer, "propose", { referenceId: refs.seed, name: "Synthetic concurrency motif" })).identity.id;
  await decide(reviewer, "confirm", { identityId: Y, expectedRevision: 1 });

  // A: revocation is in flight when a reviewer accepts the same crop. The accept must wait, then see the revocation and refuse.
  await revoker.query("begin");
  await revoker.query("select public.revoke_motif_reference($1,$2,'manager',$3)", [business, manager, refs.first]);
  const accept = decide(reviewer, "associate", { identityId: Y, referenceId: refs.first, state: "accepted" });
  assert.equal(await settled(accept), "waiting", "accept should block on the uncommitted revocation");
  await revoker.query("commit");
  await assert.rejects(accept, /evidence_ineligible/);
  assert.deepEqual(await current(refs.first), []);
  console.log("PASS an accept overlapping an uncommitted revocation waits, then refuses the revoked crop");

  // B: an accept is in flight when the crop is revoked. The revocation must wait, then close the new association with an explicit event.
  await reviewer.query("begin");
  await decide(reviewer, "associate", { identityId: Y, referenceId: refs.second, state: "accepted" });
  const revoke = revoker.query("select public.revoke_motif_reference($1,$2,'manager',$3)", [business, manager, refs.second]);
  assert.equal(await settled(revoke), "waiting", "revocation should block on the uncommitted accept");
  await reviewer.query("commit");
  await revoke;
  assert.deepEqual(await current(refs.second), [{ state: "removed", rationale: "evidence_revoked" }]);
  const trail = (await reviewer.query("select state from vision_motif_identity_associations where reference_id=$1 order by decided_at", [refs.second])).rows.map(row => row.state);
  assert.deepEqual(trail, ["accepted", "removed"]);
  console.log("PASS a revocation overlapping an uncommitted accept waits, then closes it with an evidence_revoked event");
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await revoker?.end().catch(() => {});
  await reviewer?.end().catch(() => {});
  spawnSync("pg_ctl", ["-D", join(dir, "data"), "-m", "immediate", "-w", "stop"], { stdio: "ignore", env });
  rmSync(dir, { recursive: true, force: true });
}
