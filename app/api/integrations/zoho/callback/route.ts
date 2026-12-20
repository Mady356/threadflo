import { NextRequest, NextResponse } from "next/server";
import { validateZohoOAuthCallback } from "@/lib/integrations/accounting/providers/zoho-books/oauth";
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
      await validateZohoOAuthCallback({
        state,
        businessId: user.businessId || "",
        userId: user.id,
        accountsServer: request.nextUrl.searchParams.get("accounts-server"),
      });
      return NextResponse.redirect(
        new URL(
          `/more/settings/bridge/zoho?error=${encodeURIComponent("authorization_cancelled")}`,
          request.url,
        ),
      );
    }

    const { businessId } = await AccountingService.completeZohoOAuth({
      code,
      state,
      connectedBy: user.id,
      businessId: user.businessId || "",
      accountsServer: request.nextUrl.searchParams.get("accounts-server"),
    });

    // Ensure callback business matches authenticated user business
    if (user.businessId && user.businessId !== businessId) {
      return NextResponse.redirect(
        new URL(
          "/more/settings/bridge/zoho?error=business_mismatch",
          request.url,
        ),
      );
    }

    const toConnections = request.cookies.get("tf_zoho_return")?.value === "connections";
    const done = NextResponse.redirect(
      new URL(
        toConnections ? "/more/integrations/zoho?connected=1" : "/more/settings/bridge/zoho?connected=1&select_org=1",
        request.url,
      ),
    );
    if (toConnections) done.cookies.set("tf_zoho_return", "", { path: "/api/integrations/zoho", maxAge: 0 });
    return done;
  } catch (error) {
    if (error instanceof AuthError) return authErrorResponse(error);
    const message = isAccountingError(error)
      ? error.code
      : "oauth_callback_failed";
    return NextResponse.redirect(
      new URL(
        `/more/settings/bridge/zoho?error=${encodeURIComponent(message)}`,
        request.url,
      ),
    );
  }
}
