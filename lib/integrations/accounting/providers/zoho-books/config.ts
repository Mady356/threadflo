import { zohoWritesUnlocked } from "./write-lock";
/** Zoho Books REST v3. Provider hosts are an allow-list, never user URLs. */
export const ZOHO_BOOKS_API_VERSION = "v3";
export const ZOHO_REGIONS = {
  us: {
    name: "United States",
    accounts: "https://accounts.zoho.com",
    api: "https://www.zohoapis.com",
  },
  in: {
    name: "India",
    accounts: "https://accounts.zoho.in",
    api: "https://www.zohoapis.in",
  },
  eu: {
    name: "Europe",
    accounts: "https://accounts.zoho.eu",
    api: "https://www.zohoapis.eu",
  },
  au: {
    name: "Australia",
    accounts: "https://accounts.zoho.com.au",
    api: "https://www.zohoapis.com.au",
  },
  jp: {
    name: "Japan",
    accounts: "https://accounts.zoho.jp",
    api: "https://www.zohoapis.jp",
  },
  ca: {
    name: "Canada",
    accounts: "https://accounts.zohocloud.ca",
    api: "https://www.zohoapis.ca",
  },
  cn: {
    name: "China",
    accounts: "https://accounts.zoho.com.cn",
    api: "https://www.zohoapis.com.cn",
  },
  sa: {
    name: "Saudi Arabia",
    accounts: "https://accounts.zoho.sa",
    api: "https://www.zohoapis.sa",
  },
  ae: {
    name: "United Arab Emirates",
    accounts: "https://accounts.zoho.ae",
    api: "https://www.zohoapis.ae",
  },
} as const;
export type ZohoRegion = keyof typeof ZOHO_REGIONS;
export function zohoRegion(value: string) {
  if (!Object.hasOwn(ZOHO_REGIONS, value))
    throw Error("Choose a supported Zoho data center");
  return ZOHO_REGIONS[value as ZohoRegion];
}
export function trustedZohoHost(value: string, kind: "accounts" | "api") {
  const url = new URL(value);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !["", "/"].includes(url.pathname) ||
    !Object.values(ZOHO_REGIONS).some((r) => r[kind] === url.origin)
  )
    throw Error("Untrusted Zoho host");
  return url.origin;
}
export function assertZohoRegionPair(accounts: string, api: string) {
  const a = trustedZohoHost(accounts, "accounts"),
    b = trustedZohoHost(api, "api");
  if (!Object.values(ZOHO_REGIONS).some((r) => r.accounts === a && r.api === b))
    throw Error("Zoho data center mismatch");
}
export function zohoBooksConfigured() {
  return [
    "ZOHO_CLIENT_ID",
    "ZOHO_CLIENT_SECRET",
    "ZOHO_REDIRECT_URI",
    "ZOHO_TOKEN_ENCRYPTION_KEY",
  ].every((key) => Boolean(process.env[key]?.trim()));
}
export function getZohoOAuthConfig() {
  return {
    clientId: process.env.ZOHO_CLIENT_ID?.trim() || "",
    clientSecret: process.env.ZOHO_CLIENT_SECRET?.trim() || "",
    redirectUri: process.env.ZOHO_REDIRECT_URI?.trim() || "",
  };
}
export const ZOHO_DEFAULT_ACCOUNTS_SERVER = ZOHO_REGIONS.us.accounts;
// No delete, email, bank transfer, user administration or full-access scope.
export const ZOHO_BOOKS_SCOPES = [
  "settings.READ",
  "contacts.READ",
  "contacts.CREATE",
  "invoices.READ",
  "invoices.CREATE",
  "invoices.UPDATE",
  "bills.READ",
  "bills.CREATE",
  "bills.UPDATE",
  "customerpayments.READ",
  "customerpayments.CREATE",
  "vendorpayments.READ",
  "vendorpayments.CREATE",
  "creditnotes.READ",
  "creditnotes.CREATE",
  "creditnotes.UPDATE",
  "debitnotes.READ",
  "debitnotes.CREATE",
  "debitnotes.UPDATE",
  "accountants.READ",
  "banking.READ",
]
  .map((s) => `ZohoBooks.${s}`)
  .join(",");
/** What sign-in asks for. While writes are locked the token itself cannot change the books. */
export const zohoBooksScopes = () =>
  zohoWritesUnlocked()
    ? ZOHO_BOOKS_SCOPES
    : ZOHO_BOOKS_SCOPES.split(",").filter((scope) => scope.endsWith(".READ")).join(",");
export function booksApiBase(apiDomain: string) {
  return `${trustedZohoHost(apiDomain, "api")}/books/${ZOHO_BOOKS_API_VERSION}`;
}
