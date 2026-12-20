import { NextResponse } from "next/server";
import { AccountingService } from "@/lib/integrations/accounting";
import { isAccountingError } from "@/lib/integrations/accounting/errors";
import { AuthError, authErrorResponse, requireRole } from "@/lib/server/auth";

export async function GET(request: Request) {
  try {
    const user = await requireRole(["owner", "admin"]);
    if (!user.businessId) {
      return NextResponse.json(
        { error: "Business context required" },
        { status: 400 },
      );
    }
    const { authorizeUrl } = await AccountingService.startZohoConnect(
      user.businessId,
      user.id,
      new URL(request.url).searchParams.get("region") || "us",
    );
    const response = NextResponse.redirect(authorizeUrl);
    // The Connections screens ask to come back to themselves; Bridge keeps its own settings page.
    if (new URL(request.url).searchParams.get("from") === "connections")
      response.cookies.set("tf_zoho_return", "connections", { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/api/integrations/zoho", maxAge: 900 });
    return response;
  } catch (error) {
    if (error instanceof AuthError) return authErrorResponse(error);
    if (isAccountingError(error)) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status || 400 },
      );
    }
    return NextResponse.json(
      { error: "Failed to start Zoho connect" },
      { status: 500 },
    );
  }
}
