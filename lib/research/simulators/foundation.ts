/** Original foundation fixtures only. Exact-host dispatch has no network fallback. */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { localSimulatorMode } from "../gate";
import { ResearchError } from "../contract";
import { RawNumber } from "../json";
import { STOREFRONT_HOST } from "../adapters/synthetic-storefront";
import { LEDGER_HOST } from "../adapters/synthetic-ledger";
import { StorefrontSim, LedgerSim, simulatorTransport, applyDevFaults } from "./index";
import { FixtureTransportRegistry } from "./registration";
import type { Transport } from "../http";

function encode(value: any): any {
  if (value instanceof RawNumber) return { $fixture: "number", value: value.source };
  if (value instanceof Map) return { $fixture: "map", value: [...value].map(([key, item]) => [encode(key), encode(item)]) };
  if (value instanceof Set) return { $fixture: "set", value: [...value].map(encode) };
  if (Array.isArray(value)) return value.map(encode);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, encode(item)]));
  return value;
}
function decode(value: any): any {
  if (value?.$fixture === "number") return new RawNumber(value.value);
  if (value?.$fixture === "map") return new Map(value.value.map(([key, item]: any[]) => [decode(key), decode(item)]));
  if (value?.$fixture === "set") return new Set(value.value.map(decode));
  if (Array.isArray(value)) return value.map(decode);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, decode(item)]));
  return value;
}
export function createFoundationFixtures() {
  if (!localSimulatorMode()) throw new ResearchError("Foundation fixtures require isolated loopback development", "fixture_only", 403);
  const storefront = new StorefrontSim(), ledger = new LedgerSim();
  const file = process.env.RESEARCH_FIXTURE_STATE_FILE ?? join(process.cwd(), ".research-dev", "fixture-state.json");
  mkdirSync(dirname(file), { recursive: true });
  let edited = false;
  if (existsSync(file)) {
    const stored = decode(JSON.parse(readFileSync(file, "utf8")));
    if (stored.version !== 1) throw new Error("Unsupported foundation fixture version");
    Object.assign(storefront, stored.storefront); Object.assign(ledger, stored.ledger); edited = stored.edited === true;
  }
  const fields = (object: any, keys: string[]) => Object.fromEntries(keys.map(key => [key, object[key]]));
  const persist = () => {
    const state = { version: 1, edited, storefront: fields(storefront, ["orders", "products", "customers", "tokens", "refresh", "codes", "tombstones", "clock", "version"]), ledger: fields(ledger, ["vouchers", "ledgers", "stock_items", "keys"]) };
    writeFileSync(`${file}.tmp`, JSON.stringify(encode(state)), { mode: 0o600 }); renameSync(`${file}.tmp`, file);
  };
  const registry = new FixtureTransportRegistry().register({ provider: "synthetic.storefront+ledger", hosts: [STOREFRONT_HOST, LEDGER_HOST], transport: simulatorTransport({ storefront, ledger }) });
  let applied = "";
  const transport: Transport = async (request, limits) => {
    storefront.codes.add("synthetic-auth-code"); applyDevFaults(storefront, ledger);
    try {
      const raw = readFileSync(process.env.RESEARCH_DEV_FAULTS_FILE ?? "", "utf8"), faults = JSON.parse(raw);
      if (raw !== applied) {
        applied = raw;
        if (faults.scenario?.edited === true && !edited) {
          storefront.touchOrder([...storefront.orders.keys()][0], { note: "SYNTHETIC revised source evidence" });
          ledger.vouchers[0].narration = "SYNTHETIC revised source evidence";
          edited = true;
        }
      }
      const ms = Number(faults.scenario?.responseDelayMs ?? 0);
      if (Number.isFinite(ms) && ms > 0) await new Promise(resolve => setTimeout(resolve, Math.min(ms, 500)));
    } catch { /* Optional local development fault controls. */ }
    const response = await registry.transport(request, limits); persist(); return response;
  };
  persist();
  return { transport, registry, persist };
}
