/** Owner-only setup for a separately approved, preverified isolated Tally connection. */
import { readFileSync } from "node:fs";
import { createResearchPool, verifyStore, asOwner } from "../../lib/research/db";
import { connectionBinding, seal } from "../../lib/research/sealing";
import { tallyResearch } from "../../lib/research/adapters/tally";
import { parseTallyReadTask } from "../../lib/bridge/erp/tally-research-task";

const [tenantId, actorId, connectionId, erpConnectionId, deviceId, companyGuid, asOf] = process.argv.slice(2);
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
if (![tenantId, actorId, connectionId, erpConnectionId, deviceId].every(id => uuid.test(id ?? "")))
  throw new Error("Supply UUIDs for the tenant, researcher, new research connection, ERP connection and Bridge device");
parseTallyReadTask("tally.company_info", { erpConnectionId, deviceId, companyGuid, asOf });
if (process.env.RESEARCH_LIVE_MODE !== "disabled" || process.env.RESEARCH_TRIAL_OWNER_SETUP !== "approved-isolated-test")
  throw new Error("Keep live mode disabled and explicitly select the owner-approved isolated setup");
const bearer = readFileSync(0, "utf8").trim();
if (!/^[A-Za-z0-9_-]{43}$/.test(bearer)) throw new Error("Read the test-only Bridge bearer from a protected secret pipe");

const m = tallyResearch.manifest;
const row = { id: connectionId, tenant_id: tenantId, provider: m.id, external_account_id: companyGuid };
const ciphertext = seal({ erp_connection_id: erpConnectionId, device_id: deviceId, company_guid: companyGuid,
  as_of: asOf, bridge_read_token: bearer }, connectionBinding(row));
const db = createResearchPool();
try {
  await verifyStore(db);
  await asOwner(db, async tx => {
    const result = await tx.query(`insert into research.connections
      (id,tenant_id,provider,adapter_version,contract_version,external_account_id,display_name,auth_method,created_by,credential_ciphertext)
      select $1,t.id,$2,$3,$4,$5,'Approved Tally test company','local_device',r.id,$6
      from research.tenants t join research.grants g on g.tenant_id=t.id
      join research.researchers r on r.id=g.researcher_id
      where t.id=$7 and r.id=$8 and r.disabled_at is null and g.revoked_at is null
        and g.scopes @> array['read','import','manage'] and (g.expires_at is null or g.expires_at > now())
        and t.operational_business_id is not null and t.consent_revoked_at is null and t.consent_expires_at > now()
        and t.retention_until >= current_date and not exists (select from research.store_meta where key='fixture_identity')
      returning id`,
    [connectionId, m.id, m.adapterVersion, m.contractVersion, companyGuid, ciphertext, tenantId, actorId]);
    if (!result.rowCount) throw new Error("The isolated tenant and researcher lack an active approved setup");
    console.log(`Created isolated research connection ${result.rows[0].id}. Run the scoped health check before collection.`);
  });
} finally {
  await db.end();
}
