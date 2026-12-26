import { NextResponse } from "next/server";
import { PROFILE } from "@/lib/online-agent/shop";
/** What Threadflo's agent can do, in the form Shopify asks every assistant to publish. Stores read it when the agent reads them. */
export const dynamic = "force-static";
export function GET() { return NextResponse.json(PROFILE, { headers: { "Cache-Control": "public, max-age=3600", "Access-Control-Allow-Origin": "*" } }); }
