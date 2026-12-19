/** Development fixtures for the standard worker; never falls back to network. */
import { readFileSync } from "node:fs";
import { SHIPROCKET_FIXTURE_HOST } from "../adapters/shiprocket";
import { DELHIVERY_FIXTURE_HOST } from "../adapters/delhivery";
import { shiprocketFixtureTransport, type ShiprocketFixtureOptions } from "../../../scripts/research/shiprocket-fixtures";
import { DelhiveryFixture } from "../../../scripts/research/delhivery-fixtures";
import { textBytes, type Transport } from "../http";

export function createLogisticsFixtureTransport() {
  if (process.env.NODE_ENV === "production" || process.env.VERCEL_ENV) throw new Error("Logistics fixtures are local development only");
  const shiprocketOptions: ShiprocketFixtureOptions = {};
  const shiprocket = shiprocketFixtureTransport(shiprocketOptions);
  const delhivery = new DelhiveryFixture();
  const hosts = new Set([SHIPROCKET_FIXTURE_HOST, DELHIVERY_FIXTURE_HOST]);
  const transport: Transport = async (req, limits) => {
    const host = new URL(req.url).hostname;
    if (!hosts.has(host)) throw new Error("Logistics fixture host is not registered");
    const faultsPath = process.env.RESEARCH_DEV_FAULTS_FILE;
    let faults: Record<string, unknown> = {};
    if (faultsPath) {
      try { faults = JSON.parse(readFileSync(faultsPath, "utf8")).logistics ?? {}; }
      catch { /* A missing local fault file means healthy fixtures. */ }
    }
    if (faults.rateLimit === true) return { status: 429, headers: { "retry-after": "0" }, bytes: textBytes("{}") };
    shiprocketOptions.edited = faults.edited === true;
    delhivery.edited = faults.edited === true;
    return host === SHIPROCKET_FIXTURE_HOST ? shiprocket(req, limits) : delhivery.transport(req, limits);
  };
  return { handles: (url: string) => hosts.has(new URL(url).hostname), transport };
}
