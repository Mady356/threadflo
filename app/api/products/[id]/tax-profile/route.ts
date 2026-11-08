import { NextResponse } from "next/server";
import { captureBody, captureError } from "@/lib/server/capture-http";
import { passportActor } from "@/lib/server/passport-database";
import { salesDatabase } from "@/lib/server/sales-database";
import { loadTaxProfiles, reviewTaxProfile, taxProfileAccess } from "@/lib/server/item-tax-profiles";
import { AuthError } from "@/lib/server/auth";
import { UUID } from "@/lib/server/sales-workspace";

type Context = { params: Promise<{ id: string }> };
const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: Request, { params }: Context) {
  try {
    const actor = await passportActor(request);
    const access = await taxProfileAccess(actor, (await params).id);
    const profiles = access.itemId ? (await loadTaxProfiles(actor.businessGroupId, [access.itemId])).get(access.itemId) : [];
    const visible = access.canReview ? profiles : profiles?.map(({ evidence: _evidence, reviewedBy: _reviewer, ...profile }) => profile);
    return NextResponse.json({ ...access, profiles: visible || [] }, { headers });
  } catch (error) { return captureError(error); }
}

export async function POST(request: Request, { params }: Context) {
  try {
    const origin = request.headers.get("origin");
    if (origin && origin !== new URL(request.url).origin) throw new AuthError("Request not allowed.", 403);
    const actor = await passportActor(request);
    const access = await taxProfileAccess(actor, (await params).id);
    if (!access.canReview) throw new AuthError("An authorised manager must review Item Master tax.", 403);
    const body = await captureBody(request);
    const profile = reviewTaxProfile(body, actor.userId);
    if (!UUID.test(profile.id) || (body.previous != null && !UUID.test(String(body.previous))))
      throw new AuthError("Invalid profile revision.", 400);
    const { data, error } = await salesDatabase().rpc("append_item_tax_profile", {
      p_group: actor.businessGroupId, p_item: access.itemId, p_profile: profile, p_previous: body.previous ?? null,
    });
    if (error) {
      if (error.message.includes("tax_profile_conflict")) throw new AuthError("Another review was saved. Reload this item to continue.", 409);
      throw new AuthError("Could not save this review. Retry or check migration 087.", 503);
    }
    return NextResponse.json(data, { headers });
  } catch (error) { return captureError(error); }
}
