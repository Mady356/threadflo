import { NextResponse } from "next/server";
import { connect } from "@/lib/integrations/providers/shiprocket";
import { jsonError, owner } from "@/lib/integrations/providers/route-helpers";

/** Signs in and stores only the encrypted token. The password is never returned or logged, and is kept, sealed, only if the owner ticked the box. */
export async function POST(request: Request) {
  try {
    const { businessId, userId } = await owner();
    const body = (await request.json().catch(() => ({}))) as { email?: unknown; password?: unknown; keep?: unknown } | null;
    return NextResponse.json(await connect({ email: body?.email, password: body?.password, keep: body?.keep, businessId, userId }));
  } catch (error) {
    return jsonError(error);
  }
}
