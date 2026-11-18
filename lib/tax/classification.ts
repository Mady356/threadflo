export const productForms = ["fabric", "unstitched set", "semi-stitched", "finished garment", "garment set", "accessory", "service", "other"] as const;
export type TaxProfile = {
  id: string;
  effectiveFrom: string;
  status: "unreviewed" | "suggested" | "approved" | "needs review";
  hsn: string;
  description: string;
  category: string;
  form: typeof productForms[number];
  construction: "" | "woven" | "knitted" | "crocheted" | "other";
  fibre: string;
  rule: "apparel" | "fixed";
  treatment: "standard" | "nil" | "exempt" | "zero rated" | "reverse charge";
  rate?: number;
  source: "manual" | "supplier invoice" | "ERP import" | "approved rule suggestion";
  reference: string;
  evidence: string;
  reviewedBy?: string;
  reviewedAt?: string;
};

export function validTaxDate(date: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date))
    && new Date(date).toISOString().slice(0, 10) === date;
}

export function profileAt(profiles: TaxProfile[], date: string) {
  return profiles.filter(p => p.effectiveFrom <= date)
    .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom) || String(b.reviewedAt).localeCompare(String(a.reviewedAt)))[0];
}

/** Describe the scope that can be automated without inferring a tariff code from a name. */
export function classificationIssue(p: TaxProfile) {
  if (!/^(?:\d{4}|\d{6}|\d{8})$/.test(p.hsn)) return "Enter a reviewed 4-, 6- or 8-digit HSN/SAC.";
  if (p.form === "service" ? !p.hsn.startsWith("99") : p.hsn.startsWith("99"))
    return "Goods and services require different tariff headings.";
  const chapter = p.hsn.slice(0, 2);
  if (p.rule === "apparel") {
    if (!["61", "62"].includes(chapter) || !["finished garment", "accessory", "garment set", "semi-stitched"].includes(p.form))
      return "The apparel rule requires a reviewed Chapter 61 or 62 article.";
    if (chapter === "61" ? !["knitted", "crocheted"].includes(p.construction) : !["woven", "other"].includes(p.construction))
      return "Fabric construction must agree with the apparel chapter.";
    if (p.treatment !== "standard") return "Select a reviewed special-treatment rule instead.";
  } else if (["61", "62"].includes(chapter) && p.treatment === "standard") {
    return "Standard Chapter 61/62 apparel uses the effective-dated per-piece rule.";
  } else if (!Number.isFinite(p.rate) || p.rate! < 0 || p.rate! > 100 || Math.abs(Math.round(p.rate! * 100) - p.rate! * 100) > 1e-7 ||
    (["standard", "reverse charge"].includes(p.treatment) ? p.rate === 0 : p.rate !== 0)) {
    return "Enter a GST rate consistent with the reviewed treatment.";
  }
  if (!p.description.trim() || !p.category.trim() || !p.reference.trim() || !p.evidence.trim())
    return "Record the classification, category, legal reference and evidence.";
  return null;
}

export function classificationHint(form: TaxProfile["form"], construction: TaxProfile["construction"]) {
  if (form === "semi-stitched" || form.endsWith("set"))
    return "Check construction, degree of stitching and whether components need separate headings. Record the basis for the invoiced unit.";
  if (form === "fabric") return "Check fibre, construction and the relevant fabric heading.";
  if (form === "finished garment" && construction)
    return `Check Chapter ${construction === "woven" ? "62" : construction === "other" ? "62 or the applicable heading" : "61"} against the physical article.`;
  return "Review the physical article and tariff entry.";
}
