/** Publicly labelled development identities. These are synthetic values, never merchant credentials. */
import { commerceFixtureAppIds, commerceFixtureAppSecrets, commerceFixtureConsent } from "./commerce-fixture-config";
export const fixtureBusinessId = "SYNTHETIC-RESEARCH-MERCHANT";
export const fixtureTallyCredentials = { erp_connection_id: "syn-erp-1", device_id: "syn-device-1", company_guid: "syn-tally-co-0001", as_of: "2026-11-27" };
export const fixtureZohoOrgs = ["4600000000000001", "4600000000000002"];
export const fixturePublicEnv = { ...commerceFixtureAppIds, ZOHO_RESEARCH_CLIENT_ID: "threadflo-synthetic-zoho" };
export const fixtureWorkerEnv = { ...commerceFixtureAppSecrets, ZOHO_RESEARCH_CLIENT_SECRET: "synthetic-zoho-client-secret" };
export function fixtureConsent(provider: string, state: string, redirectUri: string, host?: string) {
  const commerce = commerceFixtureConsent(provider, state, redirectUri, host);
  if (commerce) return commerce;
  const target = new URL(redirectUri);
  if (!["localhost", "127.0.0.1", "[::1]"].includes(target.hostname)) return null;
  if (!/^zoho\.books\.(com|eu|in|au|jp|ca|ae|sa)$/.test(provider)) return null;
  target.search = new URLSearchParams({ state, code: `synthetic-zoho-${provider.split(".").at(-1)}` }).toString();
  return target.pathname + target.search;
}
