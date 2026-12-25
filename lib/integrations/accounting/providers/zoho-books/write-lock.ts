/**
 * Server-wide Zoho Books write lock. Locked unless ZOHO_BOOKS_WRITES is exactly "on".
 * While locked: sign-in asks Zoho for read scopes only, the HTTP client refuses every
 * non-GET request before it leaves the server, the posting worker claims nothing, and
 * no business can turn automatic posting on. See docs/accounting/ZOHO_WRITE_LOCK.md.
 */
import { AccountingError } from "@/lib/integrations/accounting/errors";

export const ZOHO_LOCKED_MESSAGE = "Posting to Zoho Books is locked. Threadflo can only read.";
export const zohoWritesUnlocked = () => process.env.ZOHO_BOOKS_WRITES?.trim() === "on";

export function assertZohoWriteUnlocked() {
  if (!zohoWritesUnlocked())
    throw new AccountingError(ZOHO_LOCKED_MESSAGE, { code: "writes_locked", retryable: false, status: 409 });
}
/** Zoho separates granted scopes with spaces or commas, depending on the data center. */
export const splitScopes = (value: string | null | undefined) => (value ?? "").split(/[\s,]+/).filter(Boolean);
const isReadScope = (scope: string) => /\.READ$/i.test(scope);
/** Scopes that could change the books, including any .ALL grant. */
export const writeScopes = (scopes: readonly string[]) => scopes.filter((scope) => !isReadScope(scope));
