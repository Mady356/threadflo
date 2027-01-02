import { NextResponse } from "next/server";
import { forgetPassword } from "@/lib/integrations/providers/shiprocket";
import { jsonError, owner } from "@/lib/integrations/providers/route-helpers";

/** "Keep Threadflo signed in" was unticked: deletes the kept password. Ticking it needs the password, so that is part of signing in. */
export async function DELETE() {
  try {
    const { businessId } = await owner();
    return NextResponse.json(await forgetPassword(businessId));
  } catch (error) {
    return jsonError(error);
  }
}
