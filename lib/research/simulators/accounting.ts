/** Provider-owned accounting fixtures composed with the unchanged foundation host registry. */
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { ZOHO_DATA_CENTRES, ZOHO_READ_SCOPES, type ZohoDc } from "../adapters/zoho";
import { ResearchError } from "../contract";
import { createTallyBridgeResearchClient } from "../hosts/tally-bridge-client";
import { WorkerConnectorRegistry } from "../local-connectors";
import { RawNumber } from "../json";
import { join } from "node:path";
import { createFoundationFixtures } from "./foundation";
import { SyntheticBridgeChannel, TallyCompanySim } from "./tally";
import { ZohoBooksSim, ZohoOrgSim } from "./zoho";
import { accountingFixtureBusinessId, accountingFixtureTallyCredentials, accountingFixtureZohoOrgs } from "../../../scripts/research/accounting-fixture-config";
import type { Transport } from "../http";

function encode(value: any): any {
  if (value instanceof RawNumber) return { $accounting: "number", value: value.source };
  if (value instanceof Map) return { $accounting: "map", value: [...value].map(([key, item]) => [encode(key), encode(item)]) };
  if (value instanceof Set) return { $accounting: "set", value: [...value].map(encode) };
  if (Array.isArray(value)) return value.map(encode);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, encode(item)]));
  return value;
}
function decode(value: any): any {
  if (value?.$accounting === "number") return new RawNumber(value.value);
  if (value?.$accounting === "map") return new Map(value.value.map(([key, item]: any[]) => [decode(key), decode(item)]));
  if (value?.$accounting === "set") return new Set(value.value.map(decode));
  if (Array.isArray(value)) return value.map(decode);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, decode(item)]));
  return value;
}
const fields = (value: any, keys: string[]) => Object.fromEntries(keys.map(key => [key, value[key]]));
const orgId = (id: string, dc: ZohoDc) => `${id}${Object.keys(ZOHO_DATA_CENTRES).indexOf(dc)}`;

export function createAccountingFixtures() {
  // The foundation factory enforces localSimulatorMode before any state is read or written.
  const foundation = createFoundationFixtures();
  const stateFile = `${process.env.RESEARCH_FIXTURE_STATE_FILE ?? join(process.cwd(), ".research-dev", "fixture-state.json")}.accounting.json`;
  const zoho = new ZohoBooksSim(), tally = new TallyCompanySim(), bridge = new SyntheticBridgeChannel();
  for (const dc of Object.keys(ZOHO_DATA_CENTRES) as ZohoDc[]) for (const [index, id] of accountingFixtureZohoOrgs.entries())
    zoho.addOrg(dc, new ZohoOrgSim(orgId(id, dc), `SYNTHETIC merchant ${index + 1} (${dc})`));
  bridge.polls = 0;
  bridge.loaded.set(accountingFixtureTallyCredentials.device_id, tally);
  bridge.connections.set(accountingFixtureTallyCredentials.erp_connection_id, { businessId: accountingFixtureBusinessId, provider: "tally", deviceId: accountingFixtureTallyCredentials.device_id, company: tally.name, companyGuid: tally.guid, status: "connected" });
  let edited = false;
  if (existsSync(stateFile)) {
    const stored = decode(JSON.parse(readFileSync(stateFile, "utf8")));
    if (stored.version !== 1) throw new Error("Unsupported accounting fixture state version");
    Object.assign(zoho, stored.zoho); Object.assign(tally, stored.tally); Object.assign(bridge, stored.bridge);
    for (const [id, data] of stored.zohoData ?? []) if (zoho.orgs.has(id)) Object.assign(zoho.orgs.get(id)!.org, data);
    edited = stored.edited === true;
  }
  const persist = () => {
    const state = { version: 1, edited, zoho: fields(zoho, ["tokens", "refresh", "codes"]), zohoData: [...zoho.orgs].map(([id, { org }]) => [id, { data: org.data, modified: org.modified }]),
      tally: fields(tally, ["collections", "bills", "batches", "mid", "alter"]), bridge: fields(bridge, ["jobs", "byKey"]) };
    writeFileSync(`${stateFile}.tmp`, JSON.stringify(encode(state)), { mode: 0o600 }); renameSync(`${stateFile}.tmp`, stateFile);
  };
  foundation.registry.register({ provider: "zoho.books", hosts: Object.values(ZOHO_DATA_CENTRES).flatMap(dc => [dc.api, dc.accounts]), transport: async request => {
    const url = new URL(request.url);
    const code = new URLSearchParams(request.body).get("code");
    const match = /^synthetic-zoho-(in|com|eu|au|jp|ca|sa|ae)$/.exec(code ?? "");
    if (request.method === "POST" && url.pathname === "/oauth/v2/token" && match) {
      const dc = match[1] as ZohoDc;
      if (ZOHO_DATA_CENTRES[dc].accounts === url.hostname) zoho.grant(code!, dc, accountingFixtureZohoOrgs.map(id => orgId(id, dc)), ZOHO_READ_SCOPES.join(","));
    }
    return zoho.handle(request.method, url, request.headers ?? {}, request.body);
  } });
  function applySourceFaults() {
    try {
      const faults = JSON.parse(readFileSync(process.env.RESEARCH_DEV_FAULTS_FILE ?? "", "utf8"));
      if (faults.scenario?.edited === true && !edited) {
        tally.alterObject("StockItem", tally.collections.StockItem[0].GUID, { NAME: "SYNTHETIC revised stock item" });
        for (const { org } of zoho.orgs.values()) org.edit("items", org.data.items[0].item_id, "item_id", { name: "SYNTHETIC revised stock item" });
        edited = true;
      }
    } catch { /* Optional development fault controls preserve the current source state when absent. */ }
  }
  async function fixtureDelay() {
    try {
      const ms = Number(JSON.parse(readFileSync(process.env.RESEARCH_DEV_FAULTS_FILE ?? "", "utf8")).scenario?.responseDelayMs ?? 0);
      if (Number.isFinite(ms) && ms > 0) await new Promise(resolve => setTimeout(resolve, Math.min(ms, 500)));
    } catch { /* Optional local controls. */ }
  }
  const connectors = new WorkerConnectorRegistry().register("tally.bridge", async ({ operationalBusinessId }) => {
    if (operationalBusinessId !== accountingFixtureBusinessId) throw new ResearchError("Synthetic Bridge is not bound to this business", "access_denied", 403);
    const client = createTallyBridgeResearchClient(bridge, { operationalBusinessId });
    return { submit: async task => { applySourceFaults(); await fixtureDelay(); const result = await client.submit(task); persist(); return result; },
      status: async id => { applySourceFaults(); await fixtureDelay(); const result = await client.status(id); persist(); return result; } };
  });
  const transport: Transport = async (request, limits) => { applySourceFaults(); const response = await foundation.transport(request, limits); persist(); return response; };
  persist();
  return { transport, connectors, registry: foundation.registry, persist };
}
