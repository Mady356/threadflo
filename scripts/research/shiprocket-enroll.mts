/** Read one JSON login object from stdin, perform transient worker auth, queue token-only connect. */
import { createResearchPool, verifyStore } from "../../lib/research/db";
import { enrollShiprocketInWorker } from "../../lib/research/shiprocket-enrollment";
import { shiprocketFixtureTransport } from "./shiprocket-fixtures";
import "../../lib/research/adapters/index";

if (process.argv.some(arg => /password|token|email/i.test(arg))) throw new Error("Login values must arrive on stdin, never command arguments");
const synthetic = process.argv.includes("--synthetic");
if (synthetic && (process.env.NODE_ENV === "production" || process.env.VERCEL_ENV)) throw new Error("Synthetic enrollment is local only");
const actor = process.env.RESEARCH_ENROLL_RESEARCHER_ID ?? "";
const tenantId = process.env.RESEARCH_ENROLL_TENANT_ID ?? "";
if (!/^[0-9a-f-]{36}$/i.test(actor) || !/^[0-9a-f-]{36}$/i.test(tenantId)) throw new Error("Explicit researcher and tenant UUIDs are required");
const chunks: Buffer[] = [];
let size = 0;
for await (const chunk of process.stdin) {
  const buffer = Buffer.from(chunk); size += buffer.length;
  if (size > 8192) throw new Error("Transient login input exceeds limit");
  chunks.push(buffer);
}
const bytes = Buffer.concat(chunks);
let login;
try { login = JSON.parse(bytes.toString("utf8")); }
catch { throw new Error("Transient login input must be JSON"); }
finally { bytes.fill(0); chunks.forEach(chunk => chunk.fill(0)); }
const db = createResearchPool(process.env.RESEARCH_WORKER_DATABASE_URL);
try {
  await verifyStore(db);
  const result = await enrollShiprocketInWorker({ db, actor, tenantId, login, synthetic, transport: synthetic ? shiprocketFixtureTransport() : undefined });
  console.log(JSON.stringify({ operation: result.operation, status: result.status }));
} catch {
  // Provider failures must not echo input values, request bodies, tokens or stack-local material.
  console.error("Shiprocket enrollment failed; review authorization and account identity without logging login input");
  process.exitCode = 1;
} finally { if (login && typeof login === "object") login.password = ""; await db.end(); }
