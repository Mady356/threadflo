import { NextRequest, NextResponse } from "next/server";
import { googleSignInOn } from "@/lib/auth/google";
import { toE164 } from "@/lib/onboarding/phone";
import { AuthError, authErrorResponse, requireRole } from "@/lib/server/auth";
import { createInvitations } from "@/lib/server/onboarding";

export async function POST(request: NextRequest) {
  try {
    const user = await requireRole(["owner", "admin"]);
    if (!user.businessId) return NextResponse.json({ error: "Create a business first." }, { status: 400 });
    const body = await request.json() as {
      members?: Array<{ fullName?: string; countryCode?: string; nationalNumber?: string; phone?: string; role?: string }>;
    };
    const members = (body.members || []).map((member) => ({
      fullName: member.fullName || "",
      // No number at all makes a one-use link for a Google account; a number that cannot be read is a mistake.
      phoneE164: googleSignInOn() && !member.phone && !member.nationalNumber ? null
        : member.phone || toE164(member.countryCode || "91", member.nationalNumber || "") || "",
      role: member.role || "",
    }));
    if (!members.length) return NextResponse.json({ error: "Add at least one person, or skip for now." }, { status: 400 });
    if (members.some((member) => member.phoneE164 === "")) {
      return NextResponse.json({ error: "Enter a valid phone number for each person." }, { status: 400 });
    }
    const result = await createInvitations({
      businessId: user.businessId,
      invitedBy: user.id,
      members,
    });
    const origin = request.nextUrl.origin;
    return NextResponse.json({
      ...result,
      invitations: result.invitations.map((invitation) => ({
        ...invitation,
        joinPath: invitation.token ? `${origin}/join/${invitation.token}` : null,
      })),
    });
  } catch (error) {
    if (error instanceof AuthError) return authErrorResponse(error);
    return NextResponse.json({ error: "Could not save invitations." }, { status: 500 });
  }
}
