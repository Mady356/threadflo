import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { instrumentRoute, perfSpan } from "@/lib/server/performance";
import { requireOperationalActor } from "@/lib/server/operational/authz";
import { assertCaptureAccess } from "@/lib/server/capture-access";
import { loadOperationalSnapshot } from "@/lib/server/operational/load-snapshot";
import { catalogueView, supplierSlice } from "@/lib/server/purchase-source";
import { businessProductCodes, supplierParties } from "@/lib/server/purchase-source-reads";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * Purchase Entry data without the whole-business snapshot on the device.
 * GET ?entity=&view=suppliers   saved suppliers for matching and selection
 * GET ?entity=&supplier=<id>    one supplier's products, Item Masters and lines
 */
async function handleGET(request: Request) {
  try {
    const actor = await requireOperationalActor();
    const url = new URL(request.url);
    const entity = (url.searchParams.get("entity") || "").slice(0, 64);
    await assertCaptureAccess(createSupabaseAdminClient(), actor, entity, "invoice");
    const supplier = (url.searchParams.get("supplier") || "").slice(0, 128);
    if (!supplier && url.searchParams.get("view") !== "suppliers")
      throw new AuthError("Choose suppliers or one supplier", 400);
    // Bounded reads: one supplier's slice, or the supplier list and the codes in
    // use. Neither depends on the size of the rest of the business.
    let body: Record<string, unknown>;
    if (supplier) {
      const snapshot = await perfSpan("snapshot", () => loadOperationalSnapshot(actor, { skip: ["jobs", "movements", "accounting"], scope: { supplier, supplierPurchases: true } }));
      const view = await perfSpan("catalogue", () => catalogueView(snapshot.data as Parameters<typeof catalogueView>[0]));
      const codes = await perfSpan("codes", () => businessProductCodes(actor.businessGroupId));
      body = { complete: snapshot.complete && codes.complete, slice: { ...supplierSlice(view, supplier), codes: codes.codes } };
    } else {
      const [suppliers, codes] = await Promise.all([perfSpan("suppliers", () => supplierParties(actor.businessGroupId)), perfSpan("codes", () => businessProductCodes(actor.businessGroupId))]);
      body = { complete: suppliers.complete && codes.complete, suppliers: suppliers.rows, codes: codes.codes };
    }
    return NextResponse.json(body, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return error instanceof AuthError
      ? authErrorResponse(error)
      : NextResponse.json({ error: "Purchase data unavailable. Try again." }, { status: 503 });
  }
}

export const GET = instrumentRoute("purchase-source", handleGET);
