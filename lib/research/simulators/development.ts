/** Local worker fixture composition. Provider owners keep their own simulators; this module only registers and persists them. */
import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { localSimulatorMode } from "../gate";
import { ResearchError } from "../contract";
import { RawNumber } from "../json";
import { StorefrontSim, LedgerSim, simulatorTransport, applyDevFaults } from "./index";
import { STOREFRONT_HOST } from "../adapters/synthetic-storefront";
import { LEDGER_HOST } from "../adapters/synthetic-ledger";
import { FixtureTransportRegistry } from "./registration";
import { createLogisticsFixtureTransport } from "./logistics";
import { SHIPROCKET_FIXTURE_HOST } from "../adapters/shiprocket";
import { DELHIVERY_FIXTURE_HOST } from "../adapters/delhivery";
import { ZOHO_DATA_CENTRES, ZOHO_READ_SCOPES, type ZohoDc } from "../adapters/zoho";
import { ZohoBooksSim, ZohoOrgSim } from "./zoho";
import { SyntheticBridgeChannel, TallyCompanySim } from "./tally";
import { createTallyBridgeResearchClient } from "../hosts/tally-bridge-client";
import { WorkerConnectorRegistry } from "../local-connectors";
import { CommerceFixtures, shopHost, otherShopHost } from "../../../scripts/research/commerce-fixtures";
import { RAZORPAY_API, RAZORPAY_AUTH } from "../adapters/razorpay";
import { buildMetaFixture } from "../../../scripts/research/meta-ads/fixtures";
import { META_GRAPH_HOST, META_CDN_HOST } from "../adapters/meta-ads";
import { fixtureBusinessId, fixtureTallyCredentials, fixtureZohoOrgs } from "../../../scripts/research/fixture-config";
import type { Transport } from "../http";

function encode(value: any): any {
  if (value instanceof RawNumber) return { $fixture: "number", value: value.source };
  if (value instanceof Map) return { $fixture: "map", value: [...value].map(([k, v]) => [encode(k), encode(v)]) };
  if (value instanceof Set) return { $fixture: "set", value: [...value].map(encode) };
  if (Array.isArray(value)) return value.map(encode);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).filter(([, v]) => typeof v !== "function").map(([k, v]) => [k, encode(v)]));
  return value;
}
function decode(value: any): any {
  if (value?.$fixture === "number") return new RawNumber(value.value);
  if (value?.$fixture === "map") return new Map(value.value.map(([k, v]: any[]) => [decode(k), decode(v)]));
  if (value?.$fixture === "set") return new Set(value.value.map(decode));
  if (Array.isArray(value)) return value.map(decode);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, decode(v)]));
  return value;
}
const fields = (value: any, keys: string[]) => Object.fromEntries(keys.map((k) => [k, value[k]]));
const storeKeys = ["orders", "products", "customers", "tokens", "refresh", "codes", "tombstones", "clock", "version"];
const zohoKeys = ["tokens", "refresh", "codes"];
const bridgeKeys = ["jobs", "byKey"];

export function createDevelopmentFixtures() {
  if (!localSimulatorMode()) throw new ResearchError("Synthetic fixtures require an explicit isolated loopback development environment", "fixture_only", 403);
  const storefront = new StorefrontSim(), ledger = new LedgerSim(), commerce = new CommerceFixtures();
  commerce.enableUnifiedScenario();
  const meta = buildMetaFixture();
  const zoho = new ZohoBooksSim(), tally = new TallyCompanySim(), bridge = new SyntheticBridgeChannel();
  const stateFile = process.env.RESEARCH_FIXTURE_STATE_FILE ?? join(process.cwd(), ".research-dev", "fixture-state.json");
  mkdirSync(dirname(stateFile), { recursive: true });
  const orgId = (id: string, dc: ZohoDc) => `${id}${Object.keys(ZOHO_DATA_CENTRES).indexOf(dc)}`;
  for (const dc of Object.keys(ZOHO_DATA_CENTRES) as ZohoDc[]) for (const [index, id] of fixtureZohoOrgs.entries())
    zoho.addOrg(dc, new ZohoOrgSim(orgId(id, dc), `SYNTHETIC merchant ${index + 1} (${dc})`));
  let scenarioEdited = false;
  bridge.polls = 0;
  bridge.loaded.set(fixtureTallyCredentials.device_id, tally);
  bridge.connections.set(fixtureTallyCredentials.erp_connection_id, { businessId: fixtureBusinessId, provider: "tally", deviceId: fixtureTallyCredentials.device_id, company: tally.name, companyGuid: tally.guid, status: "connected" });
  if (existsSync(stateFile)) {
    const state = decode(JSON.parse(readFileSync(stateFile, "utf8")));
    if (state.version !== 1) throw new Error("Unsupported synthetic fixture state version; choose a fresh research development directory");
    scenarioEdited = state.scenarioEdited === true;
    Object.assign(storefront, state.storefront); Object.assign(ledger, state.ledger); commerce.restore(state.commerce);
    if (state.meta) Object.assign(meta.sim, state.meta);
    Object.assign(zoho, state.zoho); Object.assign(tally, state.tally); Object.assign(bridge, state.bridge);
    for (const [id, data] of state.zohoData ?? []) if (zoho.orgs.has(id)) Object.assign(zoho.orgs.get(id)!.org, data);
  }
  const persist = () => {
    const state = { version: 1, meta: fields(meta.sim, ["revision", "tokens"]), scenarioEdited, storefront: fields(storefront, storeKeys), ledger: fields(ledger, ["vouchers", "ledgers", "stock_items"]), commerce: commerce.snapshot(),
      zoho: fields(zoho, zohoKeys), zohoData: [...zoho.orgs].map(([id, { org }]) => [id, { data: org.data, modified: org.modified }]),
      tally: fields(tally, ["collections", "bills", "batches", "mid", "alter"]), bridge: fields(bridge, bridgeKeys) };
    writeFileSync(`${stateFile}.tmp`, JSON.stringify(encode(state)), { mode: 0o600 }); renameSync(`${stateFile}.tmp`, stateFile);
  };
  const registry = new FixtureTransportRegistry();
  registry.register({ provider: "synthetic.storefront+ledger", hosts: [STOREFRONT_HOST, LEDGER_HOST], transport: simulatorTransport({ storefront, ledger }) });
  registry.register({ provider: "shopify+razorpay", hosts: [shopHost, otherShopHost, RAZORPAY_API, RAZORPAY_AUTH], transport: commerce.transport });
  const logistics = createLogisticsFixtureTransport();
  registry.register({ provider: "synthetic.shiprocket+delhivery", hosts: [SHIPROCKET_FIXTURE_HOST, DELHIVERY_FIXTURE_HOST], transport: logistics.transport });
  registry.register({ provider: "meta.ads", hosts: [META_GRAPH_HOST, META_CDN_HOST], transport: meta.transport });
  registry.register({ provider: "zoho", hosts: Object.values(ZOHO_DATA_CENTRES).flatMap((dc) => [dc.api, dc.accounts]), transport: async (req) => {
    const url = new URL(req.url), code = new URLSearchParams(req.body).get("code");
    if (code?.startsWith("synthetic-zoho-")) {
      const dc = code.slice("synthetic-zoho-".length) as ZohoDc;
      if (ZOHO_DATA_CENTRES[dc]?.accounts === url.hostname) zoho.grant(code, dc, fixtureZohoOrgs.map((id) => orgId(id, dc)), ZOHO_READ_SCOPES.join(","));
    }
    return zoho.handle(req.method, url, req.headers ?? {}, req.body);
  } });
  const connectors = new WorkerConnectorRegistry().register("tally.bridge", async ({ operationalBusinessId }) => {
    if (operationalBusinessId !== fixtureBusinessId) throw new ResearchError("Synthetic Bridge is not bound to this business", "access_denied", 403);
    const client = createTallyBridgeResearchClient(bridge, { operationalBusinessId });
    return { submit: async (task) => { applySourceFaults(); await fixtureDelay(); const out = await client.submit(task); persist(); return out; }, status: async (id) => { applySourceFaults(); await fixtureDelay(); const out = await client.status(id); persist(); return out; } };
  });
  let faultRevision = "";
  function applySourceFaults() {
    try {
      const raw = readFileSync(process.env.RESEARCH_DEV_FAULTS_FILE ?? "", "utf8");
      if (raw !== faultRevision) {
        const faults = JSON.parse(raw); faultRevision = raw;
        if (faults.scenario?.edited === true && !scenarioEdited) {
          commerce.edited = true;
          meta.sim.revision = 2;
          storefront.touchOrder([...storefront.orders.keys()][0], { note: "Synthetic source revision 2" });
          tally.alterObject("StockItem", tally.collections.StockItem[0].GUID, { NAME: "Synthetic revised stock item" });
          for (const { org } of zoho.orgs.values()) org.data.items[0].name = "Synthetic revised stock item";
          scenarioEdited = true;
        }
      }
    } catch { /* Missing local fault control means the existing source state is kept. */ }
  }
  async function fixtureDelay() {
    try {
      const faults = JSON.parse(readFileSync(process.env.RESEARCH_DEV_FAULTS_FILE ?? "", "utf8"));
      const ms = Number(faults.scenario?.responseDelayMs ?? 0);
      if (Number.isFinite(ms) && ms > 0) await new Promise((resolve) => setTimeout(resolve, Math.min(ms, 500)));
    } catch { /* Development fault control is optional. */ }
  }
  const transport: Transport = async (request, limits) => {
    storefront.codes.add("synthetic-auth-code"); applyDevFaults(storefront, ledger); applySourceFaults();
    await fixtureDelay();
    const out = await registry.transport(request, limits); persist(); return out;
  };
  persist();
  return { transport, connectors, registry, persist };
}
