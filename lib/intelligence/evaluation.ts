import type { SemanticAttribute } from "@/lib/intelligence/semantic";
import { SEMANTIC_VOCABULARY } from "@/lib/intelligence/semantic";

export type EvalSourceKind = "photographed" | "pdf" | "synthetic";
export type EvalKind = "invoice" | "garment";

export type EvalFailure = {
  field: string;
  expected: string;
  predicted: string;
  reason: string | null;
};

export type FieldScore = {
  scored: boolean;
  fieldAccuracy: number | null;
  designAccuracy: number | null;
  quantityRateAccuracy: number | null;
  lineAccuracy: number | null;
  failures: EvalFailure[];
  note: string;
};

const INVOICE_FIELDS = ["supplier", "gstin", "invoiceNumber", "invoiceDate", "tax", "total"] as const;

function text(value: unknown) {
  if (value == null || value === "") return null;
  return String(value).trim();
}

function number(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return null;
}

function sameText(left: unknown, right: unknown) {
  return (text(left) || "").toLowerCase() === (text(right) || "").toLowerCase();
}

function sameNumber(left: unknown, right: unknown) {
  const a = number(left);
  const b = number(right);
  return a != null && b != null && Math.abs(a - b) <= 0.01;
}

function linesOf(value: unknown) {
  if (!value || typeof value !== "object") return [];
  const lines = (value as { lines?: unknown }).lines;
  return Array.isArray(lines) ? lines.filter((line) => line && typeof line === "object") as Array<Record<string, unknown>> : [];
}

function invoiceLabeled(label: Record<string, unknown>) {
  if (INVOICE_FIELDS.some((field) => text(label[field]) || number(label[field]) != null)) return true;
  return linesOf(label).some((line) => text(line.supplierCode) || text(line.description) || number(line.quantity) != null || number(line.rate) != null);
}

export function measureInvoiceExample(prediction: Record<string, unknown> | null, label: Record<string, unknown> | null): FieldScore {
  const empty = { fieldAccuracy: null, designAccuracy: null, quantityRateAccuracy: null, lineAccuracy: null, failures: [] as EvalFailure[] };
  if (!label || !invoiceLabeled(label)) {
    return { ...empty, scored: false, note: "No invoice labels yet. Nothing was scored." };
  }
  if (!prediction) {
    return { ...empty, scored: false, note: "This invoice is labeled, but no model output is attached, so it was not scored." };
  }
  const failures: EvalFailure[] = [];
  const checks: boolean[] = [];
  const record = (field: string, ok: boolean, expected: string) => {
    checks.push(ok);
    if (!ok) failures.push({ field, expected, predicted: "did not match", reason: null });
  };
  if (text(label.supplier)) record("supplier", sameText(prediction.supplier_name ?? prediction.supplier, label.supplier), String(label.supplier));
  if (text(label.gstin)) record("gstin", sameText(prediction.gstin_supplier ?? prediction.gstin, label.gstin), String(label.gstin));
  if (text(label.invoiceNumber)) record("invoice number", sameText(prediction.invoice_number ?? prediction.invoiceNumber, label.invoiceNumber), String(label.invoiceNumber));
  if (text(label.invoiceDate)) record("invoice date", sameText(prediction.invoice_date ?? prediction.invoiceDate, label.invoiceDate), String(label.invoiceDate));
  if (number(label.tax) != null) record("tax", sameNumber(prediction.tax_total ?? prediction.tax, label.tax), String(label.tax));
  if (number(label.total) != null) record("total", sameNumber(prediction.total, label.total), String(label.total));
  const expectedLines = linesOf(label);
  const predictedLines = linesOf(prediction).concat(Array.isArray(prediction.line_items) ? prediction.line_items as Array<Record<string, unknown>> : []);
  let designHits = 0;
  let qtyHits = 0;
  let complete = 0;
  for (const expected of expectedLines) {
    const found = predictedLines.find((line) => (text(expected.supplierCode) && sameText(line.supplier_code ?? line.supplierCode, expected.supplierCode)) || (text(expected.description) && sameText(line.raw_description ?? line.description, expected.description)));
    const codeOk = Boolean(text(expected.supplierCode) && found && sameText(found.supplier_code ?? found.supplierCode, expected.supplierCode));
    const qtyOk = number(expected.quantity) != null && number(expected.rate) != null && Boolean(found) && sameNumber(found?.quantity, expected.quantity) && sameNumber(found?.rate, expected.rate);
    if (text(expected.supplierCode)) {
      if (codeOk) designHits += 1;
      else failures.push({ field: "design code", expected: String(expected.supplierCode), predicted: found ? String(found.supplier_code ?? found.supplierCode ?? "") : "", reason: null });
    }
    if (number(expected.quantity) != null && number(expected.rate) != null) {
      if (qtyOk) qtyHits += 1;
      else failures.push({ field: "quantity and rate", expected: `${expected.quantity} at ${expected.rate}`, predicted: found ? `${found.quantity ?? ""} at ${found.rate ?? ""}` : "", reason: null });
    }
    if (codeOk && qtyOk) complete += 1;
  }
  const lineCount = expectedLines.length;
  return {
    scored: true,
    fieldAccuracy: checks.length ? checks.filter(Boolean).length / checks.length : null,
    designAccuracy: lineCount && expectedLines.some((line) => text(line.supplierCode)) ? designHits / expectedLines.filter((line) => text(line.supplierCode)).length : null,
    quantityRateAccuracy: lineCount && expectedLines.some((line) => number(line.quantity) != null && number(line.rate) != null) ? qtyHits / expectedLines.filter((line) => number(line.quantity) != null && number(line.rate) != null).length : null,
    lineAccuracy: lineCount && expectedLines.some((line) => text(line.supplierCode) && number(line.quantity) != null && number(line.rate) != null) ? complete / expectedLines.filter((line) => text(line.supplierCode) && number(line.quantity) != null && number(line.rate) != null).length : null,
    failures,
    note: failures.length ? "Labeled fields that disagreed with the model output are listed below." : "Every labeled field matched the attached model output.",
  };
}

const UNOBSERVED = new Set(["unknown", "not visible"]);

export type GarmentScore = {
  scored: boolean;
  accuracy: number | null;
  labeledAttributes: number;
  valueLabeled: number;
  unknownLabeled: number;
  correct: number;
  abstained: number;
  contradictions: number;
  unsupported: number;
  failures: EvalFailure[];
  note: string;
};

function unobserved(value: string) {
  return UNOBSERVED.has(value.trim().toLowerCase());
}

export function measureGarmentExample(prediction: Record<string, unknown> | null, label: Record<string, unknown> | null): GarmentScore {
  const attributes = label && typeof label.attributes === "object" && label.attributes ? label.attributes as Record<string, unknown> : {};
  const labeled = Object.entries(attributes).filter((entry): entry is [SemanticAttribute, string] => entry[0] in SEMANTIC_VOCABULARY && typeof entry[1] === "string" && entry[1].trim() !== "");
  const empty: GarmentScore = { scored: false, accuracy: null, labeledAttributes: 0, valueLabeled: 0, unknownLabeled: 0, correct: 0, abstained: 0, contradictions: 0, unsupported: 0, failures: [], note: "No garment attributes are labeled yet. Nothing was scored." };
  if (!labeled.length) return empty;
  const unknownLabeled = labeled.filter((entry) => unobserved(entry[1])).length;
  if (!prediction) {
    return { ...empty, labeledAttributes: labeled.length, unknownLabeled, note: "These attributes are labeled, but no model output is attached, so they were not scored." };
  }
  const proposals = Array.isArray(prediction.proposals) ? prediction.proposals as Array<Record<string, unknown>> : [];
  const rejections = Array.isArray(prediction.rejections) ? prediction.rejections as Array<Record<string, unknown>> : [];
  const failures: EvalFailure[] = [];
  let correct = 0;
  let abstained = 0;
  let contradictions = 0;
  let unsupported = 0;
  for (const [attribute, expected] of labeled) {
    const proposal = proposals.find((item) => item.attribute === attribute);
    const rejection = rejections.find((item) => item.attribute === attribute);
    const predicted = proposal && typeof proposal.value === "string" ? proposal.value : null;
    if (rejection) contradictions += 1;
    if (unobserved(expected)) {
      if (!predicted) abstained += 1;
      else {
        unsupported += 1;
        failures.push({ field: attribute, expected, predicted, reason: "The model named a value where the label is unknown or not visible." });
      }
      continue;
    }
    if (!predicted) abstained += 1;
    if (predicted === expected) {
      correct += 1;
      continue;
    }
    failures.push({
      field: attribute,
      expected,
      predicted: rejection && typeof rejection.originalValue === "string" ? rejection.originalValue : predicted || "",
      reason: rejection && typeof rejection.reason === "string" ? rejection.reason : predicted ? null : "The model abstained.",
    });
  }
  const valueLabeled = labeled.length - unknownLabeled;
  return {
    scored: true,
    accuracy: valueLabeled ? correct / valueLabeled : null,
    labeledAttributes: labeled.length,
    valueLabeled,
    unknownLabeled,
    correct,
    abstained,
    contradictions,
    unsupported,
    failures,
    note: valueLabeled ? (failures.length ? "Labeled attributes that the model missed are listed below." : "Every labeled value matched the attached model output.") : "The photograph is labeled only as unknown or not visible. Accuracy was not invented.",
  };
}

export type EvalExample = {
  id: string;
  kind: EvalKind;
  title: string;
  sourceKind: EvalSourceKind;
  label: Record<string, unknown>;
  prediction: Record<string, unknown> | null;
};

export function reliabilityReport(examples: EvalExample[]) {
  const invoices = examples.filter((example) => example.kind === "invoice");
  const garments = examples.filter((example) => example.kind === "garment");
  const scoreInvoices = (rows: EvalExample[]) => rows.map((example) => ({ example, score: measureInvoiceExample(example.prediction, example.label) })).filter((row) => row.score.scored);
  const realInvoices = scoreInvoices(invoices.filter((example) => example.sourceKind !== "synthetic"));
  const syntheticInvoices = scoreInvoices(invoices.filter((example) => example.sourceKind === "synthetic"));
  const mean = (rows: Array<{ score: FieldScore }>, key: "fieldAccuracy" | "designAccuracy" | "quantityRateAccuracy" | "lineAccuracy") => {
    const values = rows.map((row) => row.score[key]).filter((value): value is number => value != null);
    return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
  };
  const realGarments = garments.filter((example) => example.sourceKind === "photographed").map((example) => ({ example, score: measureGarmentExample(example.prediction, example.label) })).filter((row) => row.score.scored);
  const valueRows = realGarments.filter((row) => row.score.valueLabeled > 0);
  const garmentLabels = valueRows.reduce((sum, row) => sum + row.score.valueLabeled, 0);
  const garmentCorrect = valueRows.reduce((sum, row) => sum + row.score.correct, 0);
  const perAttribute = new Map<string, { labeled: number; correct: number }>();
  for (const row of valueRows) {
    const attributes = row.example.label.attributes;
    if (!attributes || typeof attributes !== "object") continue;
    for (const [attribute, expected] of Object.entries(attributes as Record<string, unknown>)) {
      if (typeof expected !== "string" || !expected.trim() || UNOBSERVED.has(expected.trim().toLowerCase())) continue;
      const failure = row.score.failures.some((item) => item.field === attribute);
      const current = perAttribute.get(attribute) || { labeled: 0, correct: 0 };
      current.labeled += 1;
      if (!failure) current.correct += 1;
      perAttribute.set(attribute, current);
    }
  }
  return {
    invoice: {
      realLabeled: realInvoices.length,
      syntheticLabeled: syntheticInvoices.length,
      benchmarkComplete: realInvoices.length >= 20,
      fieldAccuracy: realInvoices.length ? mean(realInvoices, "fieldAccuracy") : null,
      designAccuracy: realInvoices.length ? mean(realInvoices, "designAccuracy") : null,
      quantityRateAccuracy: realInvoices.length ? mean(realInvoices, "quantityRateAccuracy") : null,
      lineAccuracy: realInvoices.length ? mean(realInvoices, "lineAccuracy") : null,
      note: realInvoices.length >= 20 ? "First real-invoice benchmark only. It does not prove general reliability." : realInvoices.length ? "Fewer than 20 real labeled invoices. These scores are not a reliability claim." : "No real labeled invoices yet. Accuracy was not invented from synthetic examples.",
      failures: realInvoices.flatMap((row) => row.score.failures.map((failure) => ({ title: row.example.title, ...failure }))),
    },
    garment: {
      realLabeled: garments.filter((example) => example.sourceKind === "photographed" && example.label && typeof example.label.attributes === "object" && Object.keys(example.label.attributes as object).length).length,
      labeledAttributes: garmentLabels,
      accuracy: garmentLabels ? garmentCorrect / garmentLabels : null,
      abstained: realGarments.reduce((sum, row) => sum + row.score.abstained, 0),
      contradictions: realGarments.reduce((sum, row) => sum + row.score.contradictions, 0),
      unsupported: realGarments.reduce((sum, row) => sum + row.score.unsupported, 0),
      perAttribute: Array.from(perAttribute.entries()).map(([attribute, score]) => ({ attribute, labeled: score.labeled, correct: score.correct, accuracy: score.labeled ? score.correct / score.labeled : null })),
      note: garmentLabels ? "Accuracy covers only attributes a person labeled with a visible value. Unknown and not visible labels are excluded." : "No photographed garment values are labeled yet. Accuracy was not invented.",
      failures: realGarments.flatMap((row) => row.score.failures.map((failure) => ({ title: row.example.title, ...failure }))),
    },
  };
}
