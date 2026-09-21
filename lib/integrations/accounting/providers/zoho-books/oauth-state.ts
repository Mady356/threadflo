import { AccountingError } from "@/lib/integrations/accounting/errors";

/** Pure helper for tests — validates state equality without cookies. */
export function assertOAuthStateMatch(expected: string, received: string | null) {
  if (!expected || !received || expected !== received) {
    throw new AccountingError("Invalid OAuth state", { code: "oauth_state_invalid", retryable: false, status: 400 });
  }
}
