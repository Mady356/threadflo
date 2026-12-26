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

/** Headings whose rate turns on the sale value of each piece, or of each pair of shoes (docs/REVIEWED_GST.md).
 * Everything else has one rate, whatever it sells for. */
export function perPieceUnit(hsn: string): "piece" | "pair" | null {
  if (/^6[12]/.test(hsn)) return "piece";
  // 63 leaves out bulk bags (6305 32, 6305 33), worn clothing (6309) and rags (6310); 64 leaves out parts of shoes (6406).
  if (/^63/.test(hsn)) return /^63(?:0532|0533|09|10)/.test(hsn) ? null : "piece";
  return /^64(?!06)/.test(hsn) ? "pair" : null;
}

/** Describe the scope that can be automated without inferring a tariff code from a name. */
export function classificationIssue(p: TaxProfile) {
  if (!/^(?:\d{4}|\d{6}|\d{8})$/.test(p.hsn)) return "Enter a reviewed 4-, 6- or 8-digit HSN/SAC.";
  if (p.form === "service" ? !p.hsn.startsWith("99") : p.hsn.startsWith("99"))
    return "Goods and services require different tariff headings.";
  const chapter = p.hsn.slice(0, 2), clothes = ["61", "62"].includes(chapter), perPiece = perPieceUnit(p.hsn);
  if (p.rule === "apparel") {
    if (!perPiece || (clothes && !["finished garment", "accessory", "garment set", "semi-stitched"].includes(p.form)))
      return "The per-piece rule requires a reviewed Chapter 61, 62, 63 or 64 article.";
    if (clothes && (chapter === "61" ? !["knitted", "crocheted"].includes(p.construction) : !["woven", "other"].includes(p.construction)))
      return "Fabric construction must agree with the apparel chapter.";
    if (p.treatment !== "standard") return "Select a reviewed special-treatment rule instead.";
  } else if (perPiece && p.treatment === "standard") {
    return `Standard Chapter ${clothes ? "61/62 apparel" : chapter === "64" ? "64 footwear" : "63 articles"} ${chapter === "63" ? "use" : "uses"} the effective-dated per-piece rule.`;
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
