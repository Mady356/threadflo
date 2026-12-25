import { NextResponse } from "next/server";
import { billCheck, type BillCheckDraft } from "@/lib/app-checks/bill";
import { checksReleased } from "@/lib/app-checks/release";
import { AuthError } from "@/lib/server/auth";
import { captureError } from "@/lib/server/capture-http";
import { catalogueBranch } from "@/lib/server/item-master-catalogue";
import { assertOperationRole } from "@/lib/server/operational/authz";
import { passportActor } from "@/lib/server/passport-database";
import { boundedBody } from "@/lib/server/vision-storage";

/** Checks the sums on the draft the person has open. POST only carries the draft: nothing is stored. */
export async function POST(request: Request) {
  try {
    const body = await (await boundedBody(request, 512 * 1024)).json();
    const entity = String(body.entity || "");
    if (!checksReleased(entity)) throw new AuthError("Not found.", 404);
    const actor = await passportActor(request);
    assertOperationRole(actor.role, "purchase_inward");
    await catalogueBranch(actor, entity);
    const draft = body.draft as BillCheckDraft | undefined;
    if (!draft || typeof draft !== "object" || !draft.h || !Array.isArray(draft.lines) || draft.lines.length > 150)
      throw new AuthError("Invalid purchase.", 400);
    return NextResponse.json({ result: billCheck(draft) }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return captureError(error); }
}
