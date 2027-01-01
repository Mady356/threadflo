import { NextResponse } from "next/server";
import { AccountingService } from "@/lib/integrations/accounting";
import { isAccountingError } from "@/lib/integrations/accounting/errors";
import { AuthError, authErrorResponse, requireRole } from "@/lib/server/auth";
import { readBooks } from "@/lib/server/connection-agents/books-reader";

export const maxDuration = 60;
export async function POST() {
  try {
    const user = await requireRole(["owner", "admin"]);
    if (!user.businessId) return NextResponse.json({ error: "Business context required" }, { status: 400 });
    const result = await AccountingService.testConnection(user.businessId);
    // Reads for the lines under "What Threadflo tells you". Nothing at all while none of them is on, and it never changes this answer.
    if (result.ok) await readBooks(user.businessId).catch(() => console.error("[books] The reading after a connection test did not finish."));
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof AuthError) return authErrorResponse(error);
    if (isAccountingError(error)) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status || 400 });
    }
    return NextResponse.json({ error: "Connection test failed" }, { status: 500 });
  }
}
