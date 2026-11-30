/**
 * Research access administration. Every grant names who authorized it and why; tenants require a consent reference.
 * Owner connection (RESEARCH_DATABASE_URL). Never run this from the web host.
 *   npm run research:admin -- migrate
 *   npm run research:admin -- add-researcher <threadflo-user-id> "<name>"
 *   npm run research:admin -- add-tenant "<label>" <consent-reference> [retention-until YYYY-MM-DD] [operational-business-id]
 *   npm run research:admin -- grant <threadflo-user-id> <tenant-id> read,import,export,sensitive,manage,delete "<granted-by>" "<reason>" [expires-at]
 *   npm run research:admin -- revoke <threadflo-user-id> <tenant-id>
 *   npm run research:admin -- list
 *   npm run research:admin -- keygen <private-key-file>        (writes the private key 0600; prints only the public key and key id)
 *   npm run research:admin -- rekey                            (worker host: needs RESEARCH_CREDENTIAL_PRIVATE_KEYS, new key first)
 *   npm run research:admin -- check-isolation <web-url> <worker-url>
 *   npm run research:admin -- live-authorize "<approval-reference>" | live-withdraw
 */
import { existsSync, writeFileSync } from "node:fs";

const [cmd, ...a] = process.argv.slice(2);
if (cmd === "keygen") {
  const { generateSealingKeyPair } = await import("../../lib/research/sealing");
  if (!a[0]) throw new Error("usage: keygen <private-key-file>");
  if (existsSync(a[0])) throw new Error(`${a[0]} exists; refusing to overwrite a private key`);
  const k = generateSealingKeyPair();
  writeFileSync(a[0], k.privateKey + "\n", { mode: 0o600, flag: "wx" });
  console.log(`key id ${k.keyId}\nRESEARCH_CREDENTIAL_PUBLIC_KEY=${k.publicKey}\nprivate key written to ${a[0]} (0600). Put it only in the worker's secret store.`);
  process.exit(0);
}

const { createResearchPool, migrate, verifyStore, assertLoginRole } = await import("../../lib/research/db");
if (cmd === "check-isolation") {
  for (const [url, tier] of [[a[0], "web"], [a[1], "worker"]] as const) {
    const p = createResearchPool(url);
    try { await verifyStore(p); await assertLoginRole(p, tier); console.log(`${tier} login: isolated`); } finally { await p.end(); }
  }
  process.exit(0);
}

const db = createResearchPool();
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
    else if (cmd === "rekey") {
      await import("../../lib/research/adapters/index");
      const { rekeyConnections } = await import("../../lib/research/operations");
      console.log(await rekeyConnections(db));
    } else if (cmd === "live-authorize") {
      if (!a[0]) throw new Error("an approval reference is required");
      await db.query("insert into research.store_meta(key, value) values ('live_authorization', $1) on conflict (key) do update set value = excluded.value", [a[0]]);
      await db.query("insert into research.audit_events(actor, tenant_id, action, target) values (null, null, 'live_authorization_recorded', $1)", [a[0]]);
      console.log("recorded; the worker also needs RESEARCH_LIVE_MODE=authorized, RESEARCH_LIVE_AUTHORIZATION_REF and RESEARCH_LIVE_PROVIDERS");
    } else if (cmd === "live-withdraw") {
      await db.query("delete from research.store_meta where key = 'live_authorization'");
      await db.query("insert into research.audit_events(actor, tenant_id, action, target) values (null, null, 'live_authorization_withdrawn', null)");
      console.log("withdrawn");
    } else console.log("commands: migrate | add-researcher | add-tenant | grant | revoke | list | keygen | rekey | check-isolation | live-authorize | live-withdraw");
  }
} finally { await db.end(); }
