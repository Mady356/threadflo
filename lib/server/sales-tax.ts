import { AuthError } from "./auth";
import { loadTaxProfiles } from "./item-tax-profiles";
import { salesDatabase } from "./sales-database";
import { profileAt, validTaxDate } from "@/lib/tax/classification";
import { gstinState, validState } from "@/lib/tax/gst";
import { eInvoiceEligibility, eWayEligibility, type GstRegistrationReview } from "@/lib/tax/compliance";
import { saleTax } from "@/lib/tax/sales";
import type { VoucherDocument } from "@/lib/threadflo/voucher-config";
import type { OperationalActor } from "./operational/authz";
import { sameQuantityUnit } from "@/lib/threadflo/quantity-unit";

export async function resolveSalesTax(actor: OperationalActor, doc: VoucherDocument, products: { id: string; item_master_id?: string | null }[], customer?: { id: string; name: string; metadata?: Record<string, unknown> }) {
  const h = doc.h;
  const date = String(h.date || "");
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  if (!validTaxDate(date) || date > today) throw new AuthError("Use a valid invoice date on or before today.", 422);
  const [branch, profiles] = await Promise.all([
    salesDatabase().from("company_entities").select("name,legal_name,gstin,address,gst_registration_review")
      .eq("id", String(h.company_entity_id)).eq("business_group_id", actor.businessGroupId).maybeSingle(),
    loadTaxProfiles(actor.businessGroupId, products.map(p => p.item_master_id || p.id), date),
  ]);
  if (branch.error || !branch.data) throw new AuthError("Could not verify the selling registration. Check the GST migration and branch.", 503);
  const seller = branch.data;
  const review = seller.gst_registration_review as GstRegistrationReview | null;
  if (!review || review.gstin !== seller.gstin || review.kind !== "regular" ||
      !validTaxDate(review.reviewedOn) || review.reviewedOn > today ||
      !seller.address?.trim() || !gstinState(seller.gstin || ""))
    throw new AuthError("Set up the branch's regular GST registration, address and GSTIN before issuing a tax invoice.", 422);
  if (!h.tax_inclusive && h.tax_inclusive !== false) throw new AuthError("Choose the sale price basis in GST details.", 422);
  const savedGstin = String(customer?.metadata?.gstin || "").trim().toUpperCase();
  const enteredGstin = String(h.recipient_gstin || "").trim().toUpperCase();
  if (savedGstin && enteredGstin && savedGstin !== enteredGstin)
    throw new AuthError("Recipient GSTIN differs from the saved customer registration. Review the customer record.", 422);
  h.recipient_gstin = savedGstin || enteredGstin;
  if (h.recipient_gstin && (!customer || !gstinState(String(h.recipient_gstin))))
    throw new AuthError("Select the registered recipient and verify their GSTIN.", 422);
  h.customer_name = customer?.name || "Walk-in";
  h.seller_gstin = seller.gstin;
  h.seller_name = seller.legal_name || seller.name;
  h.seller_address = seller.address;
  for (const key of ["recipient_address", "supply_address", "transporter", "lr_no", "vehicle"]) {
    const value = String(h[key] || "").trim();
    if (value.length > 350) throw new AuthError("Keep addresses and transport details to 350 characters each.", 422);
    h[key] = value;
  }
  h.gst_reviewed = true;
  if (h.supply_mode === "delivery") {
    if (!String(h.supply_address || "").trim()) throw new AuthError("Record the delivery address and state in GST details.", 422);
    if (doc.lines.some(line => line.handover !== "Deliver"))
      throw new AuthError("Separate counter pickup and delivered items if they have different supply details.", 422);
  }
  if (h.recipient_gstin && String(h.recipient_gstin).slice(0, 2) !== (h.supply_mode === "pickup" ? gstinState(seller.gstin) : h.supply_state))
    throw new AuthError("A different bill-to registration and place of supply requires GST review before billing.", 422);
  for (const line of doc.lines) {
    const product = products.find(p => p.id === line.pid);
    const profile = product && profileAt(profiles.get(product.item_master_id || product.id) || [], date);
    line.tax_profile = profile ? JSON.stringify(profile) : undefined;
    if (!profile || profile.status !== "approved")
      throw new AuthError(`${line.name}: review its tax classification in Item Master before issuing this invoice.`, 422);
    if(line.serviceOnly && profile.form!=='service')throw new AuthError(`${line.name}: select a reviewed service SAC, not a goods classification.`,422);
    // The ordinary checkout issues a domestic tax invoice. Other treatments require the corresponding legal document.
    if (profile.treatment !== "standard") throw new AuthError(`${line.name}: ${profile.treatment} requires a reviewed document outside this checkout.`, 422);
    if (!sameQuantityUnit(typeof line.unit === "string" ? line.unit : null, typeof line.reviewed_unit === "string" ? line.reviewed_unit : null)) throw new AuthError(`${line.name}: use the configured Item Master unit.`, 422);
  }
  const { snapshot, issues } = saleTax(doc);
  if (!snapshot) throw new AuthError(issues.join(" "), 422);
  if ((h.recipient_gstin || snapshot.totals.payable >= 5_000_000) &&
      (!customer || !String(h.recipient_address || "").trim() || !validState(String(h.recipient_state || ""))))
    throw new AuthError("Record the recipient name, billing address and state in GST details.", 422);
  if (h.recipient_state && (!validState(String(h.recipient_state)) ||
      (h.recipient_gstin && String(h.recipient_state) !== gstinState(String(h.recipient_gstin)))))
    throw new AuthError("Check the recipient’s billing state and GSTIN.", 422);
  const eligibility = eInvoiceEligibility({ date, today, transaction: h.recipient_gstin ? "B2B" : "B2C", gstin: seller.gstin, review });
  const fy = Number(date.slice(0, 4)) - (date.slice(5, 7) < "04" ? 1 : 0);
  if (date >= "2021-04-01" && (review?.turnoverByYear?.[fy - 1] ?? Infinity) > 5 &&
      snapshot.lines.some(line => line.hsn.length < 6))
    throw new AuthError("Review the required HSN digits. Use six or more digits, or verify the branch’s preceding-year turnover for shorter headings.", 422);

  h.irp_status = eligibility.status;
  h.irp_reason = eligibility.reason;
  h.eway_status = eWayEligibility({ moving: h.supply_mode === "delivery", interstate: snapshot.interstate, consignmentPaise: snapshot.totals.amount });
  if (h.eway) throw new AuthError("Record the actual e-way bill with transport evidence after confirmation.", 422);
  h.tax_treatment = snapshot.interstate ? "igst" : snapshot.unionTerritory ? "cgst_utgst" : "cgst_sgst";
  if (eligibility.status !== "not_required") {
    for (const line of doc.lines) {
      const profile = JSON.parse(String(line.tax_profile));
      line.tax_profile = JSON.stringify({ ...profile, evidence: "Reviewed", reviewedBy: undefined });
      delete line.reviewed_unit;
    }
    return { eligibility, snapshot };
  }
  doc.taxSnapshot = snapshot;
  for (const line of doc.lines) {
    const tax = snapshot.lines.find(row => row.id === line.id)!;
    line.hsn = tax.hsn;
    line.gst = tax.rate;
    // The custody command checks the approved SAC identity again in its transaction.
    if (line.serviceOnly) line.tax_profile = JSON.stringify({ id: tax.profileId });
    else delete line.tax_profile;
    delete line.reviewed_unit;
  }
  return { eligibility, snapshot };
}

/** Recover the exact append-only classifications recorded at issue for a correction.
 * The original voucher stays immutable. Missing versions leave the historical
 * document readable and the existing tax reconciliation rejects a new preview. */
export async function correctionTaxDocument(group: string, issued: VoucherDocument): Promise<VoucherDocument> {
  const original = issued.taxSnapshot;
  if (!original?.lines.length || !validTaxDate(original.taxDate)) return issued;
  const byLine = new Map(original.lines.map(row => [row.id, row.profileId]));
  const needsProfile = issued.lines.filter(line => {
    const id = byLine.get(line.id);
    if (!id || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)) return false;
    try {
      const saved = JSON.parse(String(line.tax_profile));
      return saved?.id !== id || saved?.status !== "approved";
    } catch {
      return true;
    }
  });
  if (!needsProfile.length) return issued;
  const ids = [...new Set(needsProfile.map(line => byLine.get(line.id)!))];
  const { data, error } = await salesDatabase().from("item_tax_profiles")
    .select("id,profile").eq("business_group_id", group).in("id", ids).lte("effective_from", original.taxDate);
  if (error || !data) return issued;
  const profiles = new Map(data.map(row => [String(row.id), row.profile]));
  const lines = issued.lines.map(line => {
    const id = byLine.get(line.id), profile = id && profiles.get(id);
    if (!profile || profile.id !== id || profile.status !== "approved" || !profile.evidence?.trim()) return line;
    return { ...line, tax_profile: JSON.stringify({ ...profile, evidence: "Reviewed", reviewedBy: undefined }) };
  });
  return { ...issued, lines };
}
