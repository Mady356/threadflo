import { NextResponse } from "next/server";
import { deviceCategory } from "@/lib/observability/model";
import { createSupportIssue } from "@/lib/observability/issues";
import { readStockChoice, teamRequestText, type BusinessSetup } from "@/lib/onboarding/setup";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { requireOperationalActor } from "@/lib/server/operational/authz";
import { boundedBody } from "@/lib/server/vision-storage";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const headers = { "Cache-Control": "private, no-store" };
const COLUMNS = "stock_choice, records_today, chosen_at, finished_at";

async function admin(write: boolean) {
  const actor = await requireOperationalActor({ write });
  if (!["owner", "admin"].includes(actor.role)) throw new AuthError("Only an owner or someone with full access can set up the business.", 403);
  return { actor, db: createSupabaseAdminClient() };
}

/** The setup screen's facts. `setup` is null for a business that started before the setup screen did. */
export async function GET() {
  try {
    const { actor, db } = await admin(false);
    const [setup, people, invitations] = await Promise.all([
      db.from("business_setup").select(COLUMNS).eq("business_id", actor.businessId).maybeSingle(),
      db.from("user_profiles").select("user_id", { count: "exact", head: true }).eq("business_id", actor.businessId),
      db.from("business_invitations").select("status").eq("business_id", actor.businessId).in("status", ["pending", "requested"]),
    ]);
    // Before the migration there is no table, and nothing to finish.
    if (setup.error && !["42P01", "PGRST205"].includes(setup.error.code)) throw new AuthError("Setup is unavailable. Try again.", 503);
    if (people.error || invitations.error) throw new AuthError("Setup is unavailable. Try again.", 503);
    return NextResponse.json({
      setup: (setup.data as BusinessSetup | null) || null,
      people: people.count || 0,
      waiting: (invitations.data || []).filter((row) => row.status === "pending").length,
      asking: (invitations.data || []).filter((row) => row.status === "requested").length,
    }, { headers });
  } catch (error) {
    if (error instanceof AuthError) return authErrorResponse(error);
    return NextResponse.json({ error: "Setup is unavailable. Try again." }, { status: 503 });
  }
}

export async function POST(request: Request) {
  try {
    const origin = request.headers.get("origin");
    if (origin && origin !== new URL(request.url).origin) throw new AuthError("Request not allowed.", 403);
    const { actor, db } = await admin(true);
    const body = await (await boundedBody(request, 1024)).json() as Record<string, unknown>;
    if (body.action === "finish" || body.action === "reopen") {
      const { error } = await db.from("business_setup").upsert({ business_id: actor.businessId,
        finished_at: body.action === "finish" ? new Date().toISOString() : null }, { onConflict: "business_id" });
      if (error) throw new AuthError("Could not save that. Try again.", 503);
      return NextResponse.json({ ok: true }, { headers });
    }
    const wanted = readStockChoice(body);
    if (wanted.error !== undefined) throw new AuthError(wanted.error, 400);
    // The team is told first: "asked" is never shown for a request nobody received.
    if (wanted.choice === "team") {
      const sent = await createSupportIssue(actor, { description: teamRequestText(wanted.records!), route: "/more/setup", submissionId: body.submissionId },
        { deviceCategory: deviceCategory(request.headers.get("user-agent")) });
      if (!sent.ok) throw new AuthError(sent.error, sent.status);
    }
    const { error } = await db.from("business_setup").upsert({ business_id: actor.businessId, stock_choice: wanted.choice,
      records_today: wanted.records, chosen_at: new Date().toISOString() }, { onConflict: "business_id" });
    if (error) throw new AuthError(wanted.choice === "team" ? "The team has your request, but this screen could not save it. Try again." : "Could not save that. Try again.", 503);
    return NextResponse.json({ ok: true }, { headers });
  } catch (error) {
    if (error instanceof AuthError) return authErrorResponse(error);
    return NextResponse.json({ error: "Could not save that. Try again." }, { status: 500 });
  }
}
