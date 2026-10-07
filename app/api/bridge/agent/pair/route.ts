import { NextResponse } from "next/server";
import { bridgeErrorResponse, clientIp, readJson } from "@/lib/bridge/context";
import { pairDevice } from "@/lib/bridge/service";

/** Local agent redeems a short-lived pairing code for a device identity. */
export async function POST(request: Request) {
  try {
    const result = await pairDevice(await readJson(request), clientIp(request));
    return NextResponse.json(result, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return bridgeErrorResponse(error);
  }
}
