import { NextResponse } from "next/server";
import { requireResearcher } from "@/lib/research/access";
import { ResearchError } from "@/lib/research/contract";
import { assertUuid, downloadDocument } from "@/lib/research/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Original document bytes, always as an attachment so uploaded content never renders in the app origin. */
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { db, actor } = await requireResearcher();
    const doc = await downloadDocument(db, actor, assertUuid((await context.params).id));
    return new NextResponse(new Uint8Array(doc.content), {
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": `attachment; filename="${doc.filename.replace(/[^\w.\-]/g, "_")}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox",
      },
    });
  } catch (e) {
    if (e instanceof ResearchError) return NextResponse.json({ error: e.message, code: e.code }, { status: e.status });
    return NextResponse.json({ error: "Research request failed" }, { status: 500 });
  }
}
