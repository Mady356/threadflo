import { NextResponse } from "next/server";
import { AccountingService } from "@/lib/integrations/accounting";
import { AuthError, authErrorResponse, requireRole } from "@/lib/server/auth";

export async function GET() {
  try {
    const user = await requireRole(["owner", "admin"]);
    if (!user.businessId) return NextResponse.json({ error: "Business context required" }, { status: 400 });
    const status = await AccountingService.getStatus(user.businessId);
    const issues = await AccountingService.listIssues(user.businessId);
    return NextResponse.json({
      ...status,
      issues: issues.map((e) => ({
        id: e.id,
        eventType: e.event_type,
        entityType: e.entity_type,
        entityId: e.entity_id,
        status: e.status,
        lastError: e.last_error,
        createdAt: e.created_at,
      })),
    });
  } catch (error) {
    if (error instanceof AuthError) return authErrorResponse(error);
    return NextResponse.json({ error: "Failed to load status" }, { status: 500 });
  }
}

export async function POST() {
  try {
    const user = await requireRole(["owner", "admin"]);
    if (!user.businessId) return NextResponse.json({ error: "Business context required" }, { status: 400 });
    const result = await AccountingService.processOutbox(20, user.businessId);
    const status = await AccountingService.getStatus(user.businessId);
    return NextResponse.json({ result, status });
  } catch (error) {
    if (error instanceof AuthError) return authErrorResponse(error);
    return NextResponse.json({ error: "Sync failed" }, { status: 500 });
  }
}
