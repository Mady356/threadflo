import { NextResponse } from "next/server";
import { bridgeErrorResponse, readJson } from "@/lib/bridge/context";
import { issueDeviceToken } from "@/lib/bridge/service";

/** Exchange the device secret (kept in the OS keychain) for a 15-minute access token. */
export async function POST(request: Request) {
  try {
    return NextResponse.json(await issueDeviceToken(await readJson(request)), { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return bridgeErrorResponse(error);
  }
}
