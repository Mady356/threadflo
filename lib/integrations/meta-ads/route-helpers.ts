import { NextResponse } from "next/server";
import { AccountingError } from "@/lib/integrations/accounting/errors";
import { AuthError, authErrorResponse, requireRole } from "@/lib/server/auth";
import { MetaAdsError } from "./meta";

import { merchantMetaAdsReleased } from "./availability";

export const SETTINGS_PATH = "/more/integrations/meta-ads";

export async function owner() {
  if (!merchantMetaAdsReleased) throw new MetaAdsError("Not found", "unavailable", 404);
  const user = await requireRole(["owner", "admin"]);
  if (!user.businessId) throw new MetaAdsError("Business context required", "business_required", 400);
  return { userId: user.id, businessId: user.businessId };
}

export function errorCode(error: unknown) {
  return error instanceof MetaAdsError || error instanceof AccountingError ? error.code : "meta_failed";
}

export function jsonError(error: unknown) {
  if (error instanceof AuthError) return authErrorResponse(error);
  if (error instanceof MetaAdsError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
  if (error instanceof AccountingError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status || 400 });
  return NextResponse.json({ error: "Meta Ads request failed", code: "meta_failed" }, { status: 500 });
}
