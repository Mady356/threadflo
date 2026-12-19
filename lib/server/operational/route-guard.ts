import { SIGN_IN_EXPIRED } from "@/lib/auth/messages";
import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { requireOperationalActor, type OperationalActor } from "@/lib/server/operational/authz";

/** Session and business membership before any document is read or a paid reader is called. */
export async function operationalActor(): Promise<OperationalActor | NextResponse> {
  try {
    return await requireOperationalActor();
  } catch (error) {
    if (error instanceof AuthError) return authErrorResponse(error);
    return NextResponse.json({ error: SIGN_IN_EXPIRED }, { status: 401 });
  }
}

export function isActor(value: OperationalActor | NextResponse): value is OperationalActor {
  return !(value instanceof NextResponse);
}
