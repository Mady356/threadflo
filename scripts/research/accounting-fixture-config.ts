/** Public development identities only. None of these values is a merchant credential. */
export const accountingFixtureBusinessId = "SYNTHETIC-RESEARCH-MERCHANT";
export const accountingFixtureTallyCredentials = { erp_connection_id: "syn-erp-1", device_id: "syn-device-1", company_guid: "syn-tally-co-0001", as_of: "2026-11-27" };
export const accountingFixtureZohoOrgs = ["4600000000000001", "4600000000000002"];
export const accountingFixturePublicEnv = { ZOHO_RESEARCH_CLIENT_ID: "threadflo-synthetic-zoho" };

const accountsHosts: Record<string, string> = {
  in: "accounts.zoho.in", com: "accounts.zoho.com", eu: "accounts.zoho.eu", au: "accounts.zoho.com.au",
  jp: "accounts.zoho.jp", ca: "accounts.zohocloud.ca", sa: "accounts.zoho.sa", ae: "accounts.zoho.ae",
};

/** Called only behind the API's authenticated local-fixture guards; returns no secrets or organization authority. */
export function accountingFixtureConsent(provider: string, state: string, redirectUri: string): string | null {
  const match = /^zoho\.books\.(in|com|eu|au|jp|ca|sa|ae)$/.exec(provider);
  if (!match || !state || state.length > 512) return null;
  let target: URL;
  try { target = new URL(redirectUri); } catch { return null; }
  if (target.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(target.hostname) || target.username || target.password || target.search || target.hash || target.pathname !== "/api/internal/research/oauth/callback") return null;
  const dc = match[1];
  target.search = new URLSearchParams({ state, code: `synthetic-zoho-${dc}`, location: dc === "com" ? "us" : dc, "accounts-server": `https://${accountsHosts[dc]}` }).toString();
  return target.pathname + target.search;
}
