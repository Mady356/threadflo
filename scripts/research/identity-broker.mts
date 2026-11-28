import { createServer } from "node:http";
import { createResearchPool } from "../../lib/research/db";
import { createIdentityBroker } from "../../lib/research/identity";

const required = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
};
const db = createResearchPool(required("RESEARCH_IDENTITY_DATABASE_URL"), 4);
const { rows: [login] } = await db.query(`
  select not (rolbypassrls or rolsuper or rolcreaterole or rolcreatedb or rolreplication)
    and pg_has_role(current_user, 'research_identity_broker', 'MEMBER')
    and not pg_has_role(current_user, 'research_app', 'MEMBER')
    and not pg_has_role(current_user, 'research_worker', 'MEMBER')
    and not exists (select from pg_namespace n where n.nspname = 'research'
      and pg_has_role(current_user, n.nspowner, 'MEMBER'))
    and not has_table_privilege(current_user, 'research.researchers', 'SELECT,INSERT,UPDATE,DELETE')
    and not has_table_privilege(current_user, 'research.actor_tickets', 'SELECT,INSERT,UPDATE,DELETE') as ok
  from pg_roles where rolname = current_user`);
if (!login?.ok) throw new Error("Unexpected research identity broker database privileges");
db.on("error", () => console.error("Research identity database unavailable"));
const issue = createIdentityBroker(db, required("RESEARCH_IDENTITY_SUPABASE_ORIGIN"), required("RESEARCH_IDENTITY_SUPABASE_PUBLIC_KEY"));
const server = createServer({ maxHeaderSize: 12 * 1024, requestTimeout: 8000 }, async (request, response) => {
  response.setHeader("cache-control", "no-store");
  response.setHeader("content-type", "application/json");
  if (request.method !== "POST" || request.url !== "/identity/ticket") { response.writeHead(404).end(); return; }
  const authorization = request.headers.authorization;
  if (!authorization?.startsWith("Bearer ")) { response.writeHead(401).end(); return; }
  try {
    const result = await issue(authorization.slice(7));
    if (!result) { response.writeHead(403).end(); return; }
    response.end(JSON.stringify(result));
  } catch {
    console.error("Research identity verification unavailable");
    response.writeHead(503).end();
  }
});
// A private TLS ingress terminates HTTPS and proxies only this single endpoint.
server.listen(Number(process.env.RESEARCH_IDENTITY_BROKER_PORT ?? "3193"), "127.0.0.1");
