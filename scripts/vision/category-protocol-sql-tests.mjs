// Verifies the draft protocol SQL on a throwaway local Postgres cluster. Never connects to an existing server.
// The stub tables copy the exact legacy column lines from migrations 105, 106 and 107.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = new URL("../../", import.meta.url).pathname;
const line = (file, pattern) => {
  const found = readFileSync(join(root, "supabase/migrations", file), "utf8").split("\n").find(l => pattern.test(l));
  assert.ok(found, `${file} ${pattern}`);
  return found.trim().replace(/,$/, "");
};
const protocolCol = line("105_vision_capture_sessions.sql", /^\s*protocol text/);
const viewCol = line("105_vision_capture_sessions.sql", /^\s*view_role text/);
const regionObs = line("106_vision_region_observations.sql", /^\s*region_type text/);
const regionEvid = line("107_vision_region_specialist_evidence.sql", /^\s*region_type text/);

const dir = mkdtempSync(join(tmpdir(), "tf-vision-sql-"));
const port = String(55000 + Math.floor(Math.random() * 4000));
let passed = 0;
const check = (name, fn) => { fn(); passed += 1; console.log(`PASS ${name}`); };
const env = { ...process.env, LC_ALL: "C" }; // macOS: postmaster refuses an unset locale
const run = (bin, args) => execFileSync(bin, args, { stdio: "pipe", env }).toString();
const sql = (text) => {
  const r = spawnSync("psql", ["-h", dir, "-p", port, "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-qAt", "-c", text], { encoding: "utf8" });
  return { ok: r.status === 0, out: r.stdout.trim(), err: r.stderr.trim() };
};
const ok = (text) => { const r = sql(text); assert.ok(r.ok, r.err); return r.out; };
const refused = (text, code) => { const r = sql(text); assert.equal(r.ok, false, `expected refusal: ${text}`); if (code) assert.match(r.err, code); };

try {
  run("initdb", ["-D", join(dir, "data"), "-A", "trust", "-U", process.env.USER || "postgres", "--no-instructions"]);
  try { run("pg_ctl", ["-D", join(dir, "data"), "-o", `-p ${port} -k ${dir} -c listen_addresses=''`, "-w", "-l", join(dir, "log"), "start"]); }
  catch (error) { console.error(readFileSync(join(dir, "log"), "utf8")); throw new Error("throwaway cluster did not start"); }
  ok(`create role authenticated; create role anon; create role service_role;
    create table public.vision_capture_sessions (id uuid primary key, ${protocolCol});
    create table public.vision_capture_session_assets (id uuid primary key, session_id uuid not null references public.vision_capture_sessions(id), ${viewCol});
    create table public.vision_region_observations (id uuid primary key, session_id uuid not null references public.vision_capture_sessions(id), ${regionObs});
    create table public.vision_region_specialist_evidence (id uuid primary key, session_id uuid not null references public.vision_capture_sessions(id), ${regionEvid});`);
  // Historical saree data written under the legacy constraints.
  ok(`insert into vision_capture_sessions values ('00000000-0000-0000-0000-000000000001', default);
    insert into vision_capture_session_assets select gen_random_uuid(), '00000000-0000-0000-0000-000000000001', v from unnest(array['overview','body_detail','border_detail','pallu_detail','motif_detail']) v;
    insert into vision_region_observations select gen_random_uuid(), '00000000-0000-0000-0000-000000000001', r from unnest(array['body','border','pallu','motif']) r;
    insert into vision_region_specialist_evidence select gen_random_uuid(), '00000000-0000-0000-0000-000000000001', r from unnest(array['body','border','pallu','motif']) r;`);
  check("legacy schema refuses a cap session before the change", () => refused(`insert into vision_capture_sessions values (gen_random_uuid(), 'cap-v0')`));

  ok(readFileSync(join(root, "docs/architecture/category-independent-vision/sql/001_vision_protocols.draft.sql"), "utf8"));

  check("historical saree rows remain and remain valid", () => {
    assert.equal(ok(`select count(*) from vision_capture_session_assets`), "5");
    assert.equal(ok(`select count(*) from vision_region_observations`), "4");
    assert.equal(ok(`select count(*) from vision_capture_session_assets a join vision_capture_sessions s on s.id=a.session_id where not vision_protocol_allows(s.protocol,'view',a.view_role)`), "0");
    assert.equal(ok(`select count(*) from vision_region_specialist_evidence e join vision_capture_sessions s on s.id=e.session_id where not vision_protocol_allows(s.protocol,'region',e.region_type)`), "0");
  });
  check("saree defaults and accepts exactly the legacy vocabulary", () => {
    ok(`insert into vision_capture_sessions values ('00000000-0000-0000-0000-000000000002', default)`);
    assert.equal(ok(`select protocol from vision_capture_sessions where id='00000000-0000-0000-0000-000000000002'`), "saree-v1");
    for (const v of ["overview", "body_detail", "border_detail", "pallu_detail", "motif_detail"]) ok(`insert into vision_capture_session_assets values (gen_random_uuid(), '00000000-0000-0000-0000-000000000002', '${v}')`);
    for (const v of ["front", "detail", "Overview", ""]) refused(`insert into vision_capture_session_assets values (gen_random_uuid(), '00000000-0000-0000-0000-000000000002', '${v}')`, /invalid_view/);
    for (const r of ["crown", "visor", "whole"]) refused(`insert into vision_region_observations values (gen_random_uuid(), '00000000-0000-0000-0000-000000000002', '${r}')`, /invalid_region/);
  });
  check("cap session accepts cap views and regions only", () => {
    ok(`insert into vision_capture_sessions values ('00000000-0000-0000-0000-000000000003', 'cap-v0')`);
    ok(`insert into vision_capture_session_assets values (gen_random_uuid(), '00000000-0000-0000-0000-000000000003', 'front')`);
    ok(`insert into vision_region_specialist_evidence values (gen_random_uuid(), '00000000-0000-0000-0000-000000000003', 'visor')`);
    refused(`insert into vision_capture_session_assets values (gen_random_uuid(), '00000000-0000-0000-0000-000000000003', 'pallu_detail')`, /invalid_view/);
    refused(`insert into vision_region_observations values (gen_random_uuid(), '00000000-0000-0000-0000-000000000003', 'pallu')`, /invalid_region/);
  });
  check("unknown protocol is refused", () => refused(`insert into vision_capture_sessions values (gen_random_uuid(), 'shoe-v1')`, /foreign key/));
  check("moving an asset to another protocol's session re-validates", () => refused(`update vision_capture_session_assets set session_id='00000000-0000-0000-0000-000000000003' where view_role='overview' and session_id='00000000-0000-0000-0000-000000000001'`, /invalid_view/));
  check("protocol is frozen once assets exist", () => refused(`update vision_capture_sessions set protocol='cap-v0' where id='00000000-0000-0000-0000-000000000001'`, /protocol_frozen/));
  check("vocabulary is append-only", () => {
    refused(`delete from vision_protocol_vocabulary where protocol_id='saree-v1' and value='pallu'`, /vocabulary_append_only/);
    refused(`update vision_protocol_vocabulary set value='palu' where value='pallu'`, /vocabulary_append_only/);
    ok(`insert into vision_protocol_vocabulary values ('cap-v0','view','underside',false,'0.2.0')`);
  });
  check("anon cannot read protocol tables", () => assert.equal(ok(`select has_table_privilege('anon','public.vision_protocols','select')`), "f"));
  check("draft is re-runnable", () => ok(readFileSync(join(root, "docs/architecture/category-independent-vision/sql/001_vision_protocols.draft.sql"), "utf8").replace(/add constraint vision_capture_sessions_protocol_fk[^;]+;/, "validate constraint vision_capture_sessions_protocol_fk;").replace(/create policy [^;]+;/g, "")));
  console.log(`${passed} SQL checks passed on a throwaway cluster`);
} finally {
  spawnSync("pg_ctl", ["-D", join(dir, "data"), "-m", "immediate", "stop"], { stdio: "ignore" });
  rmSync(dir, { recursive: true, force: true });
}
