/** Reproducible local demo. Random local fixture credentials only; no paid model/provider connection. */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { startCluster, PLATFORM, migrationFiles, migrationText } from "./security-pg17-harness";
const cluster = await startCluster("threadflo_intelligence_redesign_test");
if (typeof cluster === "string") throw new Error(cluster);
const port = process.env.PORT || "3198";
const output = process.env.THREADFLO_STOREFRONT_OUTPUT || join(tmpdir(), "threadflo-storefront-evidence");
const env = { ...process.env, NODE_ENV: "development" as const, NEXT_PUBLIC_SUPABASE_URL: "", NEXT_PUBLIC_SUPABASE_ANON_KEY: "", SUPABASE_SERVICE_ROLE_KEY: "",
  DATABASE_URL: "", SUPABASE_DB_URL: "", OPENAI_API_KEY: "", ANTHROPIC_API_KEY: "", NEXT_PUBLIC_OPERATIONAL_BACKEND: "", SATVASEEKR_STRICT_ENV: "",
  SATVASEEKR_APP_ENV: "development", NEXT_PUBLIC_SATVASEEKR_APP_ENV: "development", BRIDGE_USE_MEMORY: "1", THREADFLO_BRIDGE_HOSTS: "127.0.0.1",
  THREADFLO_INTELLIGENCE_TEST_DATABASE_URL: `postgresql://postgres@127.0.0.1:${cluster.port}/threadflo_intelligence_redesign_test`,
  THREADFLO_INTELLIGENCE_TEST_TOKEN: randomBytes(24).toString("hex"), THREADFLO_STOREFRONT_SESSION_TICKET: randomBytes(24).toString("hex"),
  THREADFLO_STOREFRONT_FIXTURES: "1", THREADFLO_STOREFRONT_ORIGIN: `http://localhost:${port}`, INTELLIGENCE_TEST_PROVIDER: "deterministic",
  NEXT_DIST_DIR: ".next-storefront", PORT: port };
Object.assign(process.env, env);
const { intelligenceLocalDB, closeIntelligenceDB } = await import("../lib/server/intelligence-database");
const { seedStorefront } = await import("./storefront-setup");
let web: ReturnType<typeof spawn> | undefined;
try {
  await cluster.client.query(PLATFORM);
  for (const file of await migrationFiles(true)) {
    try { await cluster.client.query(await migrationText(file)); }
    catch (error) { throw new Error(`Fixture migration ${file.name} failed`, { cause: error }); }
  }
  await seedStorefront(intelligenceLocalDB()!);
  await mkdir(output, { recursive: true });
  // Local-only credentials for repeatable tests; never a committed artifact.
  await writeFile(join(output, "local-session.json"), JSON.stringify({ origin: env.THREADFLO_STOREFRONT_ORIGIN,
    ticket: env.THREADFLO_STOREFRONT_SESSION_TICKET, database: env.THREADFLO_INTELLIGENCE_TEST_DATABASE_URL }), { mode: 0o600 });
  web = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "-p", port, "--hostname", "localhost"], { env, stdio: "inherit" });
  console.log(`Local fictional Storefront demo (no model/provider calls): http://localhost:${port}/api/intelligence/storefront/session?ticket=${env.THREADFLO_STOREFRONT_SESSION_TICKET}`);
  console.log(`Local session/reproduction settings: ${join(output, "local-session.json")}`);
  await new Promise<void>(resolve => { web!.once("exit", () => resolve()); for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => resolve()); });
} finally {
  web?.kill("SIGTERM"); await closeIntelligenceDB(); await cluster.stop();
}
