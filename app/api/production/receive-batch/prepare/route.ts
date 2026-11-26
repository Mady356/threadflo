import { NextResponse } from "next/server";
import {
  productionActor,
  productionPrepareReceive,
} from "@/lib/server/production-workspace";
import { captureBody } from "@/lib/server/capture-http";
import { AuthError } from "@/lib/server/auth";
export async function POST(request: Request) {
  try {
    const actor = await productionActor(request),
      body = await captureBody(request);
    return NextResponse.json(
      await productionPrepareReceive(
        actor,
        body.entity,
        body.operation,
        body.commands,
      ),
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Output identities could not be prepared. Review before confirming.",
      },
      {
        status: error instanceof AuthError ? error.status : 503,
        headers: { "Cache-Control": "private, no-store" },
      },
    );
  }
}
