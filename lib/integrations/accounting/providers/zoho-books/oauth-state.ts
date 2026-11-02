import { timingSafeEqual } from "node:crypto";
import { AccountingError } from "@/lib/integrations/accounting/errors";
export function assertOAuthStateMatch(
  expected: string,
  received: string | null,
) {
  if (
    !expected ||
    !received ||
    Buffer.byteLength(expected) !== Buffer.byteLength(received) ||
    !timingSafeEqual(Buffer.from(expected), Buffer.from(received))
  )
    throw new AccountingError("Invalid OAuth state", {
      code: "oauth_state_invalid",
      status: 400,
    });
}
export function assertOAuthContext(
  expected: { businessId: string; userId: string },
  current: { businessId: string; userId: string },
) {
  if (
    !expected.businessId ||
    !expected.userId ||
    expected.businessId !== current.businessId ||
    expected.userId !== current.userId
  )
    throw new AccountingError("OAuth business or user changed; start again", {
      code: "oauth_business_mismatch",
      status: 403,
    });
}
