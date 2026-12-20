import { NextResponse } from "next/server";
import { AccountingError } from "@/lib/integrations/accounting/errors";
import { AuthError, authErrorResponse, requireRole } from "@/lib/server/auth";
import { ProviderError, type Provider } from "./store";

export const settingsPath = (provider: Provider) => `/more/integrations/${provider}`;
export async function owner() {
  const user = await requireRole(["owner", "admin"]);
  if (!user.businessId) throw new ProviderError("Business context required", "business_required", 400);
  return { userId: user.id, businessId: user.businessId };
}
export const errorCode = (error: unknown) => (error instanceof ProviderError || error instanceof AccountingError ? error.code : "connect_failed");
export function jsonError(error: unknown) {
  if (error instanceof AuthError) return authErrorResponse(error);
  if (error instanceof ProviderError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
  if (error instanceof AccountingError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status || 400 });
  return NextResponse.json({ error: "The request failed. Try again.", code: "connect_failed" }, { status: 500 });
}
/** Builds the five routes both providers share; only connect and callback differ. */
export function back(request: Request, provider: Provider, query: string) {
  return NextResponse.redirect(new URL(`${settingsPath(provider)}?${query}`, request.url));
}
