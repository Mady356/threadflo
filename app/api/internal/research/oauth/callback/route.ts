import { NextResponse } from "next/server";
import { requireResearcher } from "@/lib/research/access";
import { awaitOperation, completeOAuth } from "@/lib/research/connections";
import { ResearchError } from "@/lib/research/contract";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };

export async function GET(request: Request) {
  try {
    const { db, actor } = await requireResearcher();
    const url = new URL(request.url);
    const query = url.searchParams;
    const { operation } = await completeOAuth(db, actor, {
      state: query.get("state") ?? "", code: query.get("code") ?? "", callbackQuery: url.search.slice(1),
    });
    const result = await awaitOperation(db, actor, operation);
    const location = result === null ? `/internal/research?pending=${operation}` : result?.accountSelection?.id ? `/internal/research?select=${result.accountSelection.id}` : "/internal/research?connected=1";
    return new NextResponse(null, { status: 303, headers: { ...headers, Location: location } });
  } catch (error) {
    const detail = error instanceof ResearchError ? error : new ResearchError("OAuth callback failed", "internal", 500);
    return NextResponse.json({ error: detail.message, code: detail.code }, { status: detail.status, headers });
  }
}
