import { NextResponse } from "next/server";
import { passportActor } from "@/lib/server/passport-database";
import { captureBody, captureError } from "@/lib/server/capture-http";
import {
  catalogueDirectory,
  catalogueCommand,
  catalogueContext,
} from "@/lib/server/item-master-catalogue";
export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };
export async function GET(request: Request) {
  try {
    const actor = await passportActor(request),
      url = new URL(request.url),
      id = url.searchParams.get("product");
    return NextResponse.json(
      id
        ? await catalogueContext(actor, id)
        : await catalogueDirectory(actor, url),
      { headers },
    );
  } catch (e) {
    return captureError(e);
  }
}
export async function POST(request: Request) {
  try {
    const actor = await passportActor(request);
    return NextResponse.json(
      await catalogueCommand(actor, await captureBody(request)),
      { headers },
    );
  } catch (e) {
    return captureError(e);
  }
}
