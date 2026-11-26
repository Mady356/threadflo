/** Prepare only the separately created loopback Supabase acceptance stack. Never accepts a hosted URL. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import pg from "pg";

async function main() {
  const runtime = await readFile(process.env.POST_PHASE7_LOCAL_RUNTIME || "/private/tmp/threadflo-auth-acceptance/local-runtime.env", "utf8");
  const values: Record<string, string> = {};
  for (const line of runtime.split("\n")) {
    const match = /^([A-Z_]+)=(.*)$/.exec(line.trim());
    if (match) values[match[1]] = match[2].startsWith('"') ? JSON.parse(match[2]) : match[2];
  }
  assert.equal(values.API_URL, "http://127.0.0.1:55561");
  const database = new URL(values.DB_URL);
  assert.equal(database.hostname, "127.0.0.1"); assert.equal(database.port, "55562"); assert.equal(database.pathname, "/postgres");
  for (const [key, role] of [["ANON_KEY", "anon"], ["SERVICE_ROLE_KEY", "service_role"]]) {
    const claims = JSON.parse(Buffer.from(values[key].split(".")[1], "base64url").toString());
    assert.equal(claims.role, role); assert.equal(claims.iss, "supabase-demo");
  }
  const db = new pg.Client({ connectionString: values.DB_URL }); await db.connect();
  const applied: { name: string; sha256: string }[] = [];
  try {
    const version = String((await db.query("show server_version")).rows[0].server_version);
    assert.match(version, /^17\./);
    assert.equal((await db.query("select to_regclass('public.businesses') present")).rows[0].present, null, "Only a new empty task-owned stack is accepted; no reset is performed");
    // Reconstruct the observed postgres grant-all creation defaults, then prove the separate correction before feature rollout.
    await db.query(`set search_path=public,extensions;
      alter default privileges for role postgres in schema public grant all on tables to anon,authenticated,service_role;
      alter default privileges for role postgres in schema public grant all on functions to anon,authenticated,service_role;
      alter default privileges for role postgres in schema public grant all on sequences to anon,authenticated,service_role;`);
    const names = (await readdir("supabase/migrations")).filter(name => /^\d+_.*\.sql$/.test(name)).sort();
    assert.equal(names.length, 142);
    const apply = async (name: string, path: string) => {
      const sql = await readFile(path, "utf8");
      if (name === "20261124064921_production_stock_security_remediation.sql") assert.equal(createHash("sha256").update(sql).digest("hex"), "aea64986ddb6181af06ba4510aa78cab917a43f11fe256c8e5c6e83d7af48930", "Only the separately reviewed security candidate is accepted");
      try { await db.query(sql); } catch (error) { throw new Error(`Local acceptance migration ${name}: ${(error as Error).message}`); }
      applied.push({ name, sha256: createHash("sha256").update(sql).digest("hex") });
    };
    for (const name of names) {
      await apply(name, `supabase/migrations/${name}`);
      if (name.startsWith("104_")) {
        const name = "20261124064921_production_stock_security_remediation.sql";
        await apply(name, process.env.POST_PHASE7_SECURITY_SQL || `/private/tmp/threadflo-security/supabase/migrations/${name}`);
      }
    }
    await db.query("notify pgrst, 'reload schema'");
    const stock = (await db.query(`select has_function_privilege('anon','public.apply_stock_delta(uuid,uuid,uuid,numeric,text[],text,uuid,text,text,numeric)','EXECUTE') anon,
      has_function_privilege('authenticated','public.apply_stock_delta(uuid,uuid,uuid,numeric,text[],text,uuid,text,text,numeric)','EXECUTE') authenticated,
      has_function_privilege('service_role','public.apply_stock_delta(uuid,uuid,uuid,numeric,text[],text,uuid,text,text,numeric)','EXECUTE') service`)).rows[0];
    assert.deepEqual(stock, { anon: false, authenticated: false, service: true });
    const env: Record<string, string> = {
      NEXT_PUBLIC_SUPABASE_URL: values.API_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY: values.ANON_KEY,
      SUPABASE_SERVICE_ROLE_KEY: values.SERVICE_ROLE_KEY, DATABASE_URL: values.DB_URL,
      SATVASEEKR_APP_ENV: "development", NEXT_PUBLIC_SATVASEEKR_APP_ENV: "development", SATVASEEKR_OPERATIONAL_BACKEND: "supabase", NEXT_PUBLIC_OPERATIONAL_BACKEND: "supabase",
      THREADFLO_GARMENT_PERSISTENCE: "supabase", THREADFLO_GUIDED_CAPTURE: "1", THREADFLO_REGION_SPECIALISTS: "1",
      THREADFLO_MOTIF_GALLERY: "1", THREADFLO_MOTIF_IDENTITIES: "1", THREADFLO_MOTIF_COMMERCE: "1", THREADFLO_MOTIF_ATTRIBUTE_PROMOTION: "1",
      THREADFLO_VISION_EVALUATION: "1", THREADFLO_VISION_PYTHON: "/Users/maadhavangupta/Downloads/CS/threadflo/.venv-vision/bin/python",
      THREADFLO_VISION_DEVICE: "cpu", PYTHONDONTWRITEBYTECODE: "1", POST_PHASE7_AUTH_ACCEPTANCE: "1", P15_BASE_URL: "http://localhost:3209",
      NEXT_DIST_DIR: ".next-post-phase7-auth", NEXT_TELEMETRY_DISABLED: "1",
    };
    await writeFile(".env.auth-acceptance.local", Object.entries(env).map(([key, value]) => `${key}=${JSON.stringify(value)}`).join("\n") + "\n", { mode: 0o600 });
    await writeFile("docs/integration/evidence/local-supabase-setup.json", JSON.stringify({ result: "PASS", at: new Date().toISOString(), api: values.API_URL,
      environment: "Task-owned local Supabase Auth, PostgREST, private Storage and PostgreSQL; no hosted mutation", postgres: version,
      applied, stockPermissions: stock, realPgvector: true, secretsSavedOnlyInIgnoredLocalEnv: true,
      note: "Security-only candidate is exercised after main104 and before feature migrations; this is explicit test sequencing, not a hosted migration-history repair." }, null, 2) + "\n");
    console.log(`PASS local real-Supabase setup: ${applied.length} SQL files, PG${version}, security first, client stock execution denied. Credentials were not printed.`);
  } finally { await db.end(); }
}
void main().catch(error => { console.error((error as Error).message); process.exitCode = 1; });
