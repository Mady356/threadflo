import { NextResponse } from "next/server";
import { requireOperatorUser } from "@/lib/observability/access";
import { inspectSocialSearch, isSamplePlatform, sampleSocialSearch } from "@/lib/intelligence/monid-social-sample.mjs";

export const dynamic = "force-dynamic";
export const maxDuration = 160;

function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
}

async function inspect(request: Request, search: boolean) {
  if (!await requireOperatorUser()) return json({ error: "Not found" }, 404);
  const platform = new URL(request.url).searchParams.get("platform");
  if (!isSamplePlatform(platform)) return json({ error: "Choose reddit, youtube or tiktok" }, 400);
  const key = process.env.MONID_API_KEY;
  if (search && !key) return json({ error: "MONID_API_KEY is missing" }, 503);
  try {
    if (!search) return json(await inspectSocialSearch(platform));
    const result = await sampleSocialSearch(platform, key);
    return json(result, result.status === "COMPLETED" ? 200 : 202);
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Monid request failed" }, 502);
  }
}

export async function GET(request: Request) {
  return inspect(request, false);
}

export async function POST(request: Request) {
  // Browser callers must originate on the app; forms cannot submit this content type.
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return json({ error: "Origin mismatch" }, 403);
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") {
    return json({ error: "Expected application/json" }, 415);
  }
  return inspect(request, true);
}
