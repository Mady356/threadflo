import { NextResponse } from "next/server";
import {
  productionActor,
  productionReceiveBatch,
} from "@/lib/server/production-workspace";
import { captureBody } from "@/lib/server/capture-http";
import { AuthError } from "@/lib/server/auth";
import { hashPayload } from "@/lib/server/operational/authz";
export async function POST(request: Request) {
  try {
    const actor = await productionActor(request),
      body = await captureBody(request);
    return NextResponse.json(
      {
        ...(await productionReceiveBatch(
          actor,
          body.entity,
          body.operation,
          body.commands,
        )),
        requestHash: hashPayload(body),
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (e) {
    return NextResponse.json(
      {
        error:
          e instanceof AuthError
            ? e.message
            : "Receipt outcome unconfirmed. Retry the original request.",
        ...((e as { outcome?: string }).outcome === "not_applied"
          ? { outcome: "not_applied" }
          : {}),
      },
      {
        status: e instanceof AuthError ? e.status : 503,
        headers: { "Cache-Control": "no-store" },
      },
    );
  }
}
