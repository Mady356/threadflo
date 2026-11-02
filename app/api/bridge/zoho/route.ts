import { NextResponse } from "next/server";
import { bridgeRoute } from "@/lib/bridge/routes";
import {
  cloudAction,
  cloudLocal,
  cloudRead,
  cloudState,
} from "@/lib/bridge/zoho/service";
import { CloudReview } from "@/lib/bridge/zoho/types";
async function respond(task: () => Promise<unknown>) {
  try {
    return NextResponse.json(await task(), {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (e) {
    if (e instanceof CloudReview)
      return NextResponse.json(
        { error: e.message },
        { status: 409, headers: { "Cache-Control": "no-store" } },
      );
    throw e;
  }
}
export const GET = bridgeRoute(async (ctx, _body, _params, request) =>
  respond(() => {
    const q = new URL(request.url).searchParams;
    return q.get("local") === "1"
      ? cloudLocal(ctx, q)
      : q.has("resource")
        ? cloudRead(ctx, q)
        : cloudState(ctx);
  }),
);
export const POST = bridgeRoute(async (ctx, body) =>
  respond(() => cloudAction(ctx, body)),
);
