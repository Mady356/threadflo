import { NextResponse } from "next/server";
import { AuthError } from "@/lib/server/auth";
import { captureBody, captureError } from "@/lib/server/capture-http";
import { adminRole, requireVisit, salesActor } from "@/lib/server/sales-workspace";
import { salesDatabase } from "@/lib/server/sales-database";
import { ewaySource } from "@/lib/eway/source";
import { validTaxDate } from "@/lib/tax/classification";

type Context = { params: Promise<{ id: string }> };
const headers = { "Cache-Control": "private, no-store" };
const fields = "eway_number,generated_on,evidence,recorded_at,recorded_by";

export async function GET(_request: Request, { params }: Context) {
  try {
    const actor = await salesActor(), visit = await requireVisit(actor, (await params).id);
    if (visit.status !== "confirmed") throw new AuthError("Transport evidence belongs to an issued invoice.", 409);
    const { data, error } = await salesDatabase().from("sales_eway_evidence").select(fields).eq("visit_id", visit.id).maybeSingle();
    if (error) throw new AuthError("Could not load transport evidence.", 503);
    const canRecord = adminRole(actor.role);
    if (process.env.THREADFLO_EWAY_FILE !== "on" || !canRecord || data) return NextResponse.json({ evidence: data, canRecord }, { headers });
    const lines = await salesDatabase().from("sales_visit_lines").select("quantity,returned").eq("visit_id", visit.id);
    if (lines.error) throw new AuthError("Could not check what has come back on this invoice.", 503);
    const source = ewaySource(visit.document.document, lines.data.map((line: { quantity: unknown; returned: unknown }) => ({ quantity: Number(line.quantity), returned: Number(line.returned) })));
    return NextResponse.json({ evidence: data, canRecord, ...("stop" in source ? source : { source }) }, { headers });
  } catch (error) { return captureError(error); }
}

export async function POST(request: Request, { params }: Context) {
  try {
    const origin = request.headers.get("origin");
    if (origin && origin !== new URL(request.url).origin) throw new AuthError("Request not allowed.", 403);
    const actor = await salesActor(true), visit = await requireVisit(actor, (await params).id);
    if (!adminRole(actor.role)) throw new AuthError("A manager must record transport evidence.", 403);
    if (visit.status !== "confirmed" || visit.document.document.h.supply_mode !== "delivery")
      throw new AuthError("Use the issued delivery invoice for this transport reference.", 409);
    const body = await captureBody(request);
    const number = String(body.number || "").trim(), date = String(body.date || ""), evidence = String(body.evidence || "").trim();
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
    if (!/^\d{12}$/.test(number) || !validTaxDate(date) || date > today || date < visit.document.document.h.date || evidence.length < 5 || evidence.length > 500)
      throw new AuthError("Enter the 12-digit portal number, issue date and supporting reference.", 400);
    const table = () => salesDatabase().from("sales_eway_evidence");
    const { data, error } = await table().insert({
      visit_id: visit.id, eway_number: number, generated_on: date, evidence, recorded_by: actor.userId,
    }).select(fields).single();
    if (!error) return NextResponse.json({ evidence: data }, { headers });
    if (error.code === "23505") {
      const prior = await table().select(fields).eq("visit_id", visit.id).maybeSingle();
      if (prior.data?.eway_number === number && prior.data.generated_on === date && prior.data.evidence === evidence)
        return NextResponse.json({ evidence: prior.data }, { headers });
      throw new AuthError("A transport reference is already recorded. Accounts must review any correction.", 409);
    }
    throw new AuthError("Could not save the portal reference.", 503);
  } catch (error) { return captureError(error); }
}
