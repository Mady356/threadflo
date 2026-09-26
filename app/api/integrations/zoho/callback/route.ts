import { NextRequest, NextResponse } from "next/server";
import { AccountingService } from "@/lib/integrations/accounting";
import { isAccountingError } from "@/lib/integrations/accounting/errors";
import { AuthError, authErrorResponse, requireRole } from "@/lib/server/auth";

export async function GET(request: NextRequest) {
  try {
    const user = await requireRole(["owner", "admin"]);
    const code = request.nextUrl.searchParams.get("code");
    const state = request.nextUrl.searchParams.get("state");
    const oauthError = request.nextUrl.searchParams.get("error");

    if (oauthError) {
      return NextResponse.redirect(new URL(`/more/integrations/zoho?error=${encodeURIComponent(oauthError)}`, request.url));
    }

    const { businessId } = await AccountingService.completeZohoOAuth({
      code,
      state,
      connectedBy: user.id,
    });

    // Ensure callback business matches authenticated user business
    if (user.businessId && user.businessId !== businessId) {
      return NextResponse.redirect(new URL("/more/integrations/zoho?error=business_mismatch", request.url));
    }

    return NextResponse.redirect(new URL("/more/integrations/zoho?connected=1&select_org=1", request.url));
  } catch (error) {
    if (error instanceof AuthError) return authErrorResponse(error);
    const message = isAccountingError(error) ? error.message : "OAuth callback failed";
    return NextResponse.redirect(new URL(`/more/integrations/zoho?error=${encodeURIComponent(message)}`, request.url));
  }
}
