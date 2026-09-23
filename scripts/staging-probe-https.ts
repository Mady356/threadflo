/**
 * Allowlisted HTTPS probe for staging (no fetch sandbox issues).
 * Loads .env.local.staging and checks schema + auth endpoints.
 */
import { readFileSync } from "node:fs";
import https from "node:https";
import path from "node:path";

function loadEnv() {
  const file = path.join(process.cwd(), ".env.local.staging");
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const t = line.trim();
    if (!t || t.startsWith("#") || !t.includes("=")) continue;
    const i = t.indexOf("=");
    const k = t.slice(0, i).trim();
    let v = t.slice(i + 1).trim();
    if (v.includes("eyJ") && !v.startsWith("eyJ") && (k.includes("KEY") || k.includes("ANON"))) v = v.slice(v.indexOf("eyJ"));
    if (!process.env[k]) process.env[k] = v;
  }
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";
  if (anon.startsWith("eyJ")) {
    const payload = JSON.parse(Buffer.from(anon.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString());
    const ref = String(payload.ref || "");
    if (ref) {
      process.env.NEXT_PUBLIC_SUPABASE_URL = `https://${ref}.supabase.co`;
      process.env.SATVASEEKR_EXPECTED_DB_HINT = ref;
    }
  }
}

function request(method: string, urlPath: string, headers: Record<string, string>, body?: string) {
  const base = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!);
  return new Promise<{ status: number; body: string }>((resolve) => {
    const req = https.request({
      hostname: base.hostname,
      path: urlPath,
      method,
      headers,
    }, (res) => {
      let b = "";
      res.on("data", (c) => (b += c));
      res.on("end", () => resolve({ status: res.statusCode || 0, body: b }));
    });
    req.on("error", (e) => resolve({ status: 0, body: String(e) }));
    if (body) req.write(body);
    req.end();
  });
}

async function main() {
  loadEnv();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
  const svc = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  const hint = process.env.SATVASEEKR_EXPECTED_DB_HINT!;
  const checks: { name: string; ok: boolean; detail?: string }[] = [];

  checks.push({ name: "url_matches_jwt_ref", ok: url.includes(hint), detail: `${url} hint=${hint}` });
  checks.push({ name: "app_env_staging", ok: process.env.SATVASEEKR_APP_ENV === "staging" });
  checks.push({ name: "not_production_url", ok: !url.toLowerCase().includes("prod") });

  const health = await request("GET", "/auth/v1/health", { apikey: anon });
  checks.push({ name: "auth_health", ok: health.status === 200, detail: `status=${health.status}` });

  const tables = ["business_groups", "businesses", "products", "inventory_units", "operational_idempotency_keys", "demo_operational_snapshots"];
  let present = 0;
  for (const t of tables) {
    const r = await request("GET", `/rest/v1/${t}?select=id&limit=1`, {
      apikey: svc,
      Authorization: `Bearer ${svc}`,
    });
    const ok = r.status === 200;
    if (ok) present += 1;
    checks.push({ name: `table:${t}`, ok, detail: `status=${r.status} ${r.body.slice(0, 120)}` });
  }

  const report = {
    ok: checks.every((c) => c.ok),
    schemaReady: present === tables.length,
    presentTables: present,
    expectedTables: tables.length,
    checks,
    blocker: present === 0
      ? "Staging DB is empty. Add DATABASE_URL to .env.local.staging and run npm run staging:apply-migrations (or paste scripts/staging/apply-001-014.sql in SQL Editor)."
      : present < tables.length
        ? "Partial schema — finish applying 001–014."
        : null,
  };
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.schemaReady ? 0 : 2);
}

main();
