/**
 * Research access administration. Every grant names who authorized it and why; tenants require a consent reference.
 *   npm run research:admin -- migrate
 *   npm run research:admin -- add-researcher <threadflo-user-id> "<name>"
 *   npm run research:admin -- add-tenant "<label>" <consent-reference> [retention-until YYYY-MM-DD] [operational-business-id]
 *   npm run research:admin -- grant <threadflo-user-id> <tenant-id> read,import,export,sensitive,manage,delete "<granted-by>" "<reason>" [expires-at]
 *   npm run research:admin -- revoke <threadflo-user-id> <tenant-id>
 *   npm run research:admin -- list
 */
const { createResearchPool, migrate, verifyStore } = await import("../../lib/research/db");
const db = createResearchPool();
const [cmd, ...a] = process.argv.slice(2);
try {
  if (cmd === "migrate") { await migrate(db); await verifyStore(db); console.log("research schema up to date"); }
  else {
    await verifyStore(db);
    if (cmd === "add-researcher") console.log((await db.query("insert into research.researchers(external_user_id, display_name) values ($1, $2) on conflict (external_user_id) do update set display_name = excluded.display_name, disabled_at = null returning id", [a[0], a[1]])).rows[0]);
    else if (cmd === "add-tenant") console.log((await db.query("insert into research.tenants(label, consent_reference, consent_recorded_at, retention_until, operational_business_id) values ($1, $2, now(), $3, $4) returning id", [a[0], a[1], a[2] || null, a[3] || null])).rows[0]);
    else if (cmd === "grant") {
      if (!a[3] || !a[4]) throw new Error("granted-by and reason are required");
      console.log((await db.query(`insert into research.grants(researcher_id, tenant_id, scopes, granted_by, reason, expires_at)
        select r.id, $2, $3, $4, $5, $6 from research.researchers r where r.external_user_id = $1
        on conflict (researcher_id, tenant_id) do update set scopes = excluded.scopes, granted_by = excluded.granted_by, reason = excluded.reason, expires_at = excluded.expires_at, revoked_at = null returning id`,
        [a[0], a[1], a[2].split(","), a[3], a[4], a[5] || null])).rows[0] ?? "no such researcher");
      await db.query("insert into research.audit_events(actor, tenant_id, action, target, detail) values (null, $1, 'grant_changed', $2, $3)", [a[1], a[0], JSON.stringify({ scopes: a[2], by: a[3] })]);
    } else if (cmd === "revoke") {
      await db.query("update research.grants g set revoked_at = now() from research.researchers r where r.id = g.researcher_id and r.external_user_id = $1 and g.tenant_id = $2", [a[0], a[1]]);
      await db.query("insert into research.audit_events(actor, tenant_id, action, target) values (null, $1, 'grant_revoked', $2)", [a[1], a[0]]);
      console.log("revoked");
    } else if (cmd === "list") console.table((await db.query(`select r.external_user_id, r.display_name, t.label, t.id tenant_id, g.scopes, g.expires_at, g.revoked_at from research.grants g join research.researchers r on r.id = g.researcher_id join research.tenants t on t.id = g.tenant_id order by 1, 3`)).rows);
    else console.log("commands: migrate | add-researcher | add-tenant | grant | revoke | list");
  }
} finally { await db.end(); }
