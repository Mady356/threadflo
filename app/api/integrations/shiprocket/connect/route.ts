import { NextResponse } from "next/server";
import { connect } from "@/lib/integrations/providers/shiprocket";
import { jsonError, owner } from "@/lib/integrations/providers/route-helpers";

/** Signs in once and stores only the encrypted token. The password is never stored, returned or logged. */
export async function POST(request: Request) {
  try {
    const { businessId, userId } = await owner();
    const body = (await request.json().catch(() => ({}))) as { email?: unknown; password?: unknown } | null;
    return NextResponse.json(await connect({ email: body?.email, password: body?.password, businessId, userId }));
  } catch (error) {
    return jsonError(error);
  }
}
