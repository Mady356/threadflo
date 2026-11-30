/**
 * Classifies app/api route handlers by walking the route and the modules it calls.
 * A route is not "session" merely because the word auth appears in a comment.
 */
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";

const root = process.cwd();
const api = join(root, "app/api");

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else if (name === "route.ts" || name === "route.tsx") out.push(path);
  }
  return out;
}

function resolveImport(from: string, spec: string) {
  if (spec.startsWith("@/")) spec = join(root, spec.slice(2));
  else if (spec.startsWith(".")) spec = join(dirname(from), spec);
  else return null;
  for (const suffix of ["", ".ts", ".tsx", ".mjs"]) {
    try { if (statSync(spec + suffix).isFile()) return spec + suffix; } catch { /* next */ }
  }
  return null;
}

const AUTH = [
  ["requireOperationalActor", "operational_actor"],
  ["requireAuth(", "session"],
  ["auth.getUser", "session"],
  [".auth.signOut", "session"],
  ["requireResearcher", "research_broker"],
  ["authenticateDevice", "device_credential"],
  ["withOperator", "operator_allowlist"],
  ["requireOperatorUser", "operator_allowlist"],
  ["timingSafeEqual", "bearer_secret"],
  ["verifyZohoWebhookSignature", "webhook_signature"],
  ["verifyWhatsapp", "webhook_signature"],
  ["devIdentityAllowed", "dev_fixture"],
] as const;

function markers(source: string) {
  return AUTH.filter(([needle]) => source.includes(needle)).map(([, label]) => label);
}

function calledImports(source: string, file: string) {
  const files: string[] = [];
  const importRe = /import\s+([\s\S]*?)\s+from\s+["']([^"']+)["']/g;
  let match: RegExpExecArray | null;
  while ((match = importRe.exec(source))) {
    const spec = match[2];
    const resolved = resolveImport(file, spec);
    if (!resolved || !resolved.startsWith(root)) continue;
    const names = match[1].replace(/type\s+/g, "").replace(/[{}]/g, " ").split(/[^A-Za-z0-9_]+/).filter((n) => n.length > 2);
    if (names.some((name) => source.includes(`${name}(`))) files.push(resolved);
  }
  return files;
}

function classify(file: string) {
  const source = readFileSync(file, "utf8");
  const seen = new Set<string>([file]);
  const queue = [file, ...calledImports(source, file)];
  const found = new Set<string>(markers(source));
  let depth = 0;
  while (queue.length && depth < 80) {
    const next = queue.shift()!;
    if (seen.has(next) && next !== file) continue;
    seen.add(next);
    depth += 1;
    if (next === file) continue;
    let text = "";
    try { text = readFileSync(next, "utf8"); } catch { continue; }
    for (const mark of markers(text)) found.add(mark);
    if (found.size) break;
    for (const child of calledImports(text, next)) if (!seen.has(child)) queue.push(child);
  }
  const methods = ["GET", "POST", "PUT", "PATCH", "DELETE"].filter((method) => new RegExp(`export (?:async function|const) ${method}\\b`).test(source));
  const mutates = methods.some((method) => method !== "GET");
  const route = "/" + relative(join(root, "app"), file).replace(/\/route\.tsx?$/, "").replace(/\\/g, "/");
  const db = /createSupabaseAdminClient|\.rpc\(/.test(source) ? "service_role_or_rpc" : /\.from\(/.test(source) ? "supabase_table" : "delegated_or_none";
  let authentication = "no_actor_check";
  let exception = "handler and called modules were read; no actor, session, broker, device, or signature check was found";
  if (/status:\s*410/.test(source) && found.size === 0) { authentication = "retired"; exception = "handler returns 410 and does not touch tenant data"; }
  else if (found.has("webhook_signature")) { authentication = "webhook_signature"; exception = "provider webhook; signature, not an actor session"; }
  else if (found.has("research_broker")) { authentication = "research_broker"; exception = ""; }
  else if (found.has("operational_actor")) { authentication = "operational_actor"; exception = ""; }
  else if (found.has("operator_allowlist")) { authentication = "operator_allowlist"; exception = "listed operators only; missing operators get 404"; }
  else if (found.has("device_credential")) { authentication = "device_credential"; exception = "paired Bridge device credential, not a browser actor"; }
  else if (found.has("session")) { authentication = "session"; exception = ""; }
  else if (found.has("bearer_secret")) { authentication = "bearer_secret"; exception = "worker or cron bearer; not a browser actor"; }
  else if (found.has("dev_fixture")) { authentication = "dev_fixture"; exception = "local fixture identity only"; }
  else if (source.includes("PUBLIC_ROUTE_EXCEPTION")) {
    authentication = "documented_exception";
    exception = source.match(/PUBLIC_ROUTE_EXCEPTION = "([^"]+)"/)?.[1] ?? "documented public or fixture exception";
  }
  return {
    route, methods, mutates, authentication,
    actor: authentication === "operational_actor" ? "requireOperationalActor via call path" : authentication === "session" ? "Supabase session via call path" : authentication,
    tenantScope: authentication === "operational_actor" ? "actor.businessId" : authentication === "research_broker" ? "research grant" : "see handler",
    permission: authentication === "operational_actor" ? "role and business membership; write roles checked when the handler asks" : authentication,
    database: db,
    exception,
    evidence: relative(root, file),
  };
}

const rows = walk(api).map(classify).sort((a, b) => a.route.localeCompare(b.route));
const summary = {
  routes: rows.length,
  noActorCheck: rows.filter((row) => row.authentication === "no_actor_check").map((row) => row.route),
  byAuthentication: rows.reduce<Record<string, number>>((acc, row) => { acc[row.authentication] = (acc[row.authentication] ?? 0) + 1; return acc; }, {}),
};
const out = join(root, "docs/architecture/connect-infrastructure/route-auth-inventory.json");
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify({ summary, routes: rows }, null, 2) + "\n");
console.log(JSON.stringify(summary, null, 2));
