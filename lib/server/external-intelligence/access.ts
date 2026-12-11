import { timingSafeEqual } from "node:crypto";
import { cookies, headers } from "next/headers";
import { requireOperatorUser } from "@/lib/observability/access";
import { isOperator } from "@/lib/observability/operators";
import { intelligenceLocalDB } from "@/lib/server/intelligence-database";

/**
 * External Intelligence is a founder tool: only configured Threadflo operators
 * (THREADFLO_OPERATOR_USER_IDS) may use it. Everyone else gets "not found".
 *
 * The isolated loopback fixture (no Supabase) has no real sign-in, so it maps
 * a shared test token plus a fixture persona to a fixed user id. Operator
 * status is still decided by the same isOperator() check as production.
 */
export const LOCAL_USERS = {
  operator: "30000000-0000-4000-8000-0000000000a1",
  merchant: "30000000-0000-4000-8000-0000000000b1",
} as const;
export const LOCAL_COOKIE = "tf_external_intelligence_local";

export type Operator = { userId: string };

function sameSecret(a: string, b: string) {
  return a.length > 0 && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

export function localPersona(token: string, persona: string): Operator | null {
  if (!intelligenceLocalDB()) return null;
  const expected = process.env.THREADFLO_INTELLIGENCE_TEST_TOKEN || "";
  if (!sameSecret(expected, token)) return null;
  const userId = LOCAL_USERS[persona as keyof typeof LOCAL_USERS];
  return userId ? { userId } : null;
}

export async function externalIntelligenceOperator(): Promise<Operator | null> {
  if (intelligenceLocalDB()) {
    const h = await headers();
    let token = h.get("x-intelligence-test-token") || "";
    let persona = h.get("x-intelligence-test-user") || "";
    if (!token) {
      let value = (await cookies()).get(LOCAL_COOKIE)?.value || "";
      try {
        value = decodeURIComponent(value);
      } catch {
        value = "";
      }
      const at = value.indexOf(":");
      persona = at > 0 ? value.slice(0, at) : "";
      token = at > 0 ? value.slice(at + 1) : "";
    }
    const user = localPersona(token, persona);
    return user && isOperator(user.userId) ? user : null;
  }
  const user = await requireOperatorUser();
  return user ? { userId: user.id } : null;
}
