import { NextResponse } from "next/server";
import { takeNews } from "@/lib/server/connection-agents/courier-news";

/**
 * Shiprocket posts parcel news here (docs/agents/connection-agents-shiprocket-reading.md). There is no session: the id in the address and
 * the token in the x-api-key header are checked by takeNews. Every refusal is the same 404. It wants an answer within 5 seconds.
 */
export const dynamic = "force-dynamic";
const MOST = 256 * 1024;
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const json = async () => {
    if (Number(request.headers.get("content-length") ?? 0) > MOST) return null;
    const text = await request.text();
    try { return text.length > MOST ? null : JSON.parse(text); } catch { return null; }
  };
  try {
    return await takeNews((await params).id, request.headers.get("x-api-key"), json) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Not found" }, { status: 404 });
  } catch { return NextResponse.json({ error: "Not done" }, { status: 503 }); }
}
