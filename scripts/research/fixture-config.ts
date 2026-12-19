/** Publicly labelled development identities. These are synthetic values, never merchant credentials. */
import { commerceFixtureAppIds, commerceFixtureAppSecrets, commerceFixtureConsent } from "./commerce-fixture-config";
import { ZOHO_DATA_CENTRES, type ZohoDc } from "../../lib/research/adapters/zoho";

export const fixtureBusinessId = "SYNTHETIC-RESEARCH-MERCHANT";
export const fixtureTallyCredentials = { erp_connection_id: "syn-erp-1", device_id: "syn-device-1", company_guid: "syn-tally-co-0001", as_of: "2026-11-27" };
export const fixtureZohoOrgs = ["4600000000000001", "4600000000000002"];
export const fixturePublicEnv = { ...commerceFixtureAppIds, ZOHO_RESEARCH_CLIENT_ID: "threadflo-synthetic-zoho" };
export const fixtureWorkerEnv = { ...commerceFixtureAppSecrets, ZOHO_RESEARCH_CLIENT_SECRET: "synthetic-zoho-client-secret" };
export function fixtureConsent(provider: string, state: string, redirectUri: string, host?: string) {
  if (!state || state.length > 512) return null;
  let target: URL;
  try { target = new URL(redirectUri); } catch { return null; }
  if (target.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(target.hostname) ||
      target.username || target.password || target.search || target.hash ||
      target.pathname !== "/api/internal/research/oauth/callback") return null;
  const commerce = commerceFixtureConsent(provider, state, redirectUri, host);
  if (commerce) return commerce;
  const match = /^zoho\.books\.(in|com|eu|au|jp|ca|sa|ae)$/.exec(provider);
  if (!match) return null;
  const dc = match[1] as ZohoDc;
  target.search = new URLSearchParams({
    state, code: `synthetic-zoho-${dc}`, location: dc === "com" ? "us" : dc,
    "accounts-server": `https://${ZOHO_DATA_CENTRES[dc].accounts}`,
  }).toString();
  return target.pathname + target.search;
}
