/** Zoho Books API configuration — version isolated for easy upgrades. */

export const ZOHO_BOOKS_API_VERSION = process.env.ZOHO_API_VERSION || "v4";

export function zohoBooksConfigured(): boolean {
  return Boolean(
    process.env.ZOHO_CLIENT_ID?.trim()
    && process.env.ZOHO_CLIENT_SECRET?.trim()
    && process.env.ZOHO_REDIRECT_URI?.trim()
    && process.env.ZOHO_TOKEN_ENCRYPTION_KEY?.trim(),
  );
}

export function getZohoOAuthConfig() {
  const clientId = process.env.ZOHO_CLIENT_ID?.trim() || "";
  const clientSecret = process.env.ZOHO_CLIENT_SECRET?.trim() || "";
  const redirectUri = process.env.ZOHO_REDIRECT_URI?.trim() || "";
  return { clientId, clientSecret, redirectUri };
}

/** Default accounts host when data center unknown (overridden by OAuth response). */
export const ZOHO_DEFAULT_ACCOUNTS_SERVER = "https://accounts.zoho.com";

export const ZOHO_BOOKS_SCOPES = [
  "ZohoBooks.fullaccess.all",
].join(",");

export function booksApiBase(apiDomain: string): string {
  const domain = apiDomain.replace(/\/$/, "");
  return `${domain}/books/${ZOHO_BOOKS_API_VERSION}`;
}
