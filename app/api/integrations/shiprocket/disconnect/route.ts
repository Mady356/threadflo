import { NextResponse } from "next/server";
import { disconnect } from "@/lib/integrations/providers/shiprocket";
import { jsonError, owner } from "@/lib/integrations/providers/route-helpers";

export async function POST() {
  try {
    const { businessId } = await owner();
    return NextResponse.json(await disconnect(businessId));
  } catch (error) {
    return jsonError(error);
  }
}
