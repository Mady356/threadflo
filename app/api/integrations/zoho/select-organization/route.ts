import { NextRequest, NextResponse } from "next/server";
import { AccountingService } from "@/lib/integrations/accounting";
import { isAccountingError } from "@/lib/integrations/accounting/errors";
import { AuthError, authErrorResponse, requireRole } from "@/lib/server/auth";

export async function POST(request: NextRequest) {
  try {
    const user = await requireRole(["owner", "admin"]);
    if (!user.businessId) return NextResponse.json({ error: "Business context required" }, { status: 400 });
    const body = await request.json() as { organizationId?: string; organizationName?: string };
    if (!body.organizationId) {
      return NextResponse.json({ error: "organizationId is required" }, { status: 400 });
    }
    const result = await AccountingService.selectZohoOrganization({
      businessId: user.businessId,
      organizationId: body.organizationId,
      organizationName: body.organizationName,
    });
    return NextResponse.json({
      ok: result.test.ok,
      test: result.test,
      connection: result.connection ? AccountingService.sanitizeConnection(result.connection) : null,
    });
  } catch (error) {
    if (error instanceof AuthError) return authErrorResponse(error);
    if (isAccountingError(error)) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status || 400 });
    }
    return NextResponse.json({ error: "Failed to select organization" }, { status: 500 });
  }
}
