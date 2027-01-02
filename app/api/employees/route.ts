import { NextResponse } from "next/server";
import { AuthError } from "@/lib/server/auth";
import { captureActor } from "@/lib/server/smart-capture";
import { captureBody } from "@/lib/server/capture-http";
import { readTeam, setHired } from "@/lib/employees/server";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const failed = (e: unknown) => NextResponse.json({ error: e instanceof AuthError ? e.message : "That did not work. Nothing was changed. Try again." }, { status: e instanceof AuthError ? e.status : 500, headers });

/** The AI employees this business can hire, and what each has in hand for the person asking. */
export async function GET(request: Request) {
  try { return NextResponse.json(await readTeam(await captureActor(request)), { headers }); } catch (e) { return failed(e); }
}
/** `{ employee, hire }`. Owners and admins only. */
export async function POST(request: Request) {
  try { const actor = await captureActor(request), body = await captureBody(request) as { employee?: unknown; hire?: unknown } | null; return NextResponse.json(await setHired(actor, body?.employee, body?.hire), { headers }); } catch (e) { return failed(e); }
}
