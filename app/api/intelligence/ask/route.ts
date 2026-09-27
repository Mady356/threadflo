import { NextResponse } from "next/server";
import { answerFromRecords, emptyLedger } from "@/lib/intelligence/ask";
import { openKnowledgeStore } from "@/lib/intelligence/knowledge-runtime";
import { loadBusinessLedger } from "@/lib/intelligence/ledger";
import { requireOperationalActor } from "@/lib/server/operational/authz";
import { visualProfile, hostedVisualWrites, requireBusiness } from "@/lib/server/visual-request";
import type { AppRole } from "@/lib/auth-types";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as { question?: string; productId?: string; conversationId?: string; businessId?: string } | null;
  const question = body?.question?.trim() || "";
  if (!question) return NextResponse.json({ error: "Ask a question first." }, { status: 400 });
  const access = await requireBusiness(body?.businessId || null);
  if (access.error || !access.businessId) return NextResponse.json({ error: "Sign in to ask about this business." }, { status: access.error || 401 });
  let role: AppRole = hostedVisualWrites() ? "viewer" : "owner";
  const profile = await visualProfile();
  if (profile?.role) role = profile.role as AppRole;
  let ledger = emptyLedger(access.businessId);
  try {
    const actor = await requireOperationalActor();
    if (actor.businessId !== access.businessId && actor.businessGroupId !== access.businessId) {
      return NextResponse.json({ error: "That question is about another business." }, { status: 403 });
    }
    role = actor.role;
    ledger = await loadBusinessLedger({ ...actor, businessId: access.businessId });
  } catch {
    ledger = emptyLedger(access.businessId);
  }
  const store = await openKnowledgeStore();
  const conversationId = body?.conversationId || crypto.randomUUID();
  const previous = body?.conversationId ? await store.conversation(access.businessId, body.conversationId) : [];
  const productId = body?.productId || previous.at(-1)?.productId || null;
  const knowledge = productId ? await store.resolve(access.businessId, productId).catch(() => null) : null;
  const reply = answerFromRecords({
    question,
    role,
    actorBusinessId: access.businessId,
    requestedBusinessId: body?.businessId || access.businessId,
    ledger,
    knowledge,
    previousProductId: previous.at(-1)?.productId || productId,
  });
  await store.rememberTurn({ businessId: access.businessId, userId: access.userId, conversationId, question, answer: reply.text, productId: reply.productId });
  return NextResponse.json({ ...reply, conversationId });
}
