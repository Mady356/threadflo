import { createHash, timingSafeEqual } from "node:crypto";

const OPERATOR_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function operatorIds(raw = process.env.THREADFLO_OPERATOR_USER_IDS) {
  return new Set((raw || "").split(",").map((value) => value.trim().toLowerCase()).filter((value) => OPERATOR_ID.test(value)));
}

export function isOperator(userId: string | null | undefined, raw = process.env.THREADFLO_OPERATOR_USER_IDS) {
  return Boolean(userId && operatorIds(raw).has(userId.toLowerCase()));
}

/** Shared-secret check for the retention route. Short or missing tokens never match. */
export function bearerMatches(authorization: string | null | undefined, expected = process.env.OPS_PRUNE_TOKEN) {
  if (!expected || expected.length < 16 || !authorization?.startsWith("Bearer ")) return false;
  const provided = authorization.slice("Bearer ".length).trim();
  if (!provided) return false;
  const got = createHash("sha256").update(provided).digest();
  const want = createHash("sha256").update(expected).digest();
  return timingSafeEqual(got, want);
}
