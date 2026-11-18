import { NextResponse } from "next/server";
import { captureBody, captureError } from "@/lib/server/capture-http";
import { passportActor } from "@/lib/server/passport-database";
import { catalogueBranch } from "@/lib/server/item-master-catalogue";
import { salesDatabase } from "@/lib/server/sales-database";
import { assertOperationRole } from "@/lib/server/operational/authz";
import { loadTaxProfiles } from "@/lib/server/item-tax-profiles";
import { AuthError } from "@/lib/server/auth";
import { UUID } from "@/lib/server/sales-workspace";
import { profileAt, validTaxDate } from "@/lib/tax/classification";
import { purchaseTaxWarning } from "@/lib/tax/purchase";

export async function POST(request: Request) {
  try {
    const actor = await passportActor(request);
    assertOperationRole(actor.role, "purchase_inward");
    const body = await captureBody(request);
    const entity = String(body.entity || ""), date = String(body.date || "");
    await catalogueBranch(actor, entity);
    if (!validTaxDate(date) || !Array.isArray(body.lines) || body.lines.length > 150)
      throw new AuthError("Invalid supplier tax review.", 400);
    const lines = (body.lines as Record<string, unknown>[]).filter(line => line && UUID.test(String(line.pid || "")));
    const ids = [...new Set(lines.map(line => String(line.pid)))];
    if (!ids.length) return NextResponse.json({ warnings: {} });
    const { data: products, error } = await salesDatabase().from("products").select("id,item_master_id")
      .eq("business_group_id", actor.businessGroupId).eq("current_entity_id", entity).in("id", ids);
    if (error) throw new AuthError("Could not verify matched products.", 503);
    const byId = new Map((products || []).map(product => [product.id, product.item_master_id || product.id]));
    const profiles = await loadTaxProfiles(actor.businessGroupId, [...byId.values()], date);
    const warnings = Object.fromEntries(lines.filter(line => byId.has(String(line.pid))).flatMap(line => {
      const profile = profileAt(profiles.get(byId.get(String(line.pid))) || [], date);
      const warning = purchaseTaxWarning({ profile, date, supplierGstin: String(body.supplierGstin || ""),
        placeOfSupply: String(body.placeOfSupply || ""), supplierHsn: String(line.hsn || "").slice(0, 12),
        supplierRate: line.gst == null || line.gst === "" ? undefined : Number(line.gst), quantity: Number(line.qty),
        unit: String(line.unit || ""), unitPrice: Number(line.rate), discountPercent: Number(line.disc || 0),
        reverseCharge: body.reverse === true, adjusted: body.adjusted === true,
      });
      return warning ? [[String(line.id), warning]] : [];
    }));
    return NextResponse.json({ warnings }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return captureError(error); }
}
