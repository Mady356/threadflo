import { NextResponse } from "next/server";
import { AccountingService } from "@/lib/integrations/accounting";
import { isAccountingError } from "@/lib/integrations/accounting/errors";
import { AuthError, authErrorResponse, requireRole } from "@/lib/server/auth";

export async function POST() {
  try {
    const user = await requireRole(["owner", "admin"]);
    if (!user.businessId) return NextResponse.json({ error: "Business context required" }, { status: 400 });
    await AccountingService.disconnect(user.businessId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof AuthError) return authErrorResponse(error);
    if (isAccountingError(error)) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status || 400 });
    }
    return NextResponse.json({ error: "Disconnect failed" }, { status: 500 });
  }
}
