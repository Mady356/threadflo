import { NextResponse } from "next/server";
import { checksReleased } from "@/lib/app-checks/release";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { CHECKS } from "@/lib/server/checks";

export const dynamic = "force-dynamic";

/** Read only. A branch that is not switched on gets the same answer as an unknown check. */
export async function GET(request: Request, { params }: { params: Promise<{ check: string }> }) {
  try {
    const { check } = await params;
    const search = new URL(request.url).searchParams;
    const entity = search.get("entity") || "";
    if (!Object.hasOwn(CHECKS, check) || !checksReleased(entity)) throw new AuthError("Not found.", 404);
    const result = await CHECKS[check]({ entity, params: search });
    return NextResponse.json({ result }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return error instanceof AuthError
      ? authErrorResponse(error)
      : NextResponse.json({ error: "This check is unavailable." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
