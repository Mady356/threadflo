import { NextRequest, NextResponse } from "next/server";
import { AuthError, authErrorResponse, requireRole } from "@/lib/server/auth";
import { changeMemberRole, removeMember } from "@/lib/server/onboarding";

export async function PATCH(request: NextRequest, context: { params: Promise<{ userId: string }> }) {
  try {
    const actor = await requireRole(["owner", "admin"]);
    if (!actor.businessId || !actor.role) return NextResponse.json({ error: "No business is active." }, { status: 400 });
    const { userId } = await context.params;
    const body = await request.json() as { role?: string };
    const result = await changeMemberRole({
      actorId: actor.id,
      actorRole: actor.role,
      businessId: actor.businessId,
      targetUserId: userId,
      nextRole: body.role || "",
    });
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof AuthError) return authErrorResponse(error);
    return NextResponse.json({ error: "Could not change the role." }, { status: 500 });
  }
}

export async function DELETE(_request: NextRequest, context: { params: Promise<{ userId: string }> }) {
  try {
    const actor = await requireRole(["owner", "admin"]);
    if (!actor.businessId || !actor.role) return NextResponse.json({ error: "No business is active." }, { status: 400 });
    const { userId } = await context.params;
    await removeMember({
      actorId: actor.id,
      actorRole: actor.role,
      businessId: actor.businessId,
      targetUserId: userId,
    });
    return NextResponse.json({ removed: true });
  } catch (error) {
    if (error instanceof AuthError) return authErrorResponse(error);
    return NextResponse.json({ error: "Could not remove the member." }, { status: 500 });
  }
}
