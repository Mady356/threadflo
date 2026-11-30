import { ResultCache } from "@/lib/async-work";
import { appendFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { prepareInvoiceImage } from "@/lib/intelligence/image-quality";
import { invoiceToPurchaseFields } from "@/lib/intelligence/ocr-contract";
import { documentExtractionService } from "@/lib/server/vision-provider";

export type OCRKind = "invoice" | "product_photo" | "document";
export type OCRStatus = "extracted" | "failed" | "not_configured" | "invalid_file";

export type OCRSource = {
  mediaId: string;
  mediaUrl: string;
  mimeType: string;
  fileName?: string | null;
  fileSize: number;
  notes?: string | null;
  businessGroupId?: string | null;
  actorUserId?: string | null;
};

export type UniversalOCRResult = {
  request_id: string;
  media_id: string;
  provider: "openai" | "none";
  model?: string;
  status: OCRStatus;
  kind: OCRKind;
  review_required: true;
  confidence: number;
  monthly_usage_count?: number;
  error?: string;
  notes?: string;
  invoice_number?: string | null;
  invoice_date?: string | null;
  document_type?: string | null;
  supplier_name?: string | null;
  supplier_guess?: string | null;
  supplier_address?: string | null;
  supplier_phone?: string | null;
  supplier_email?: string | null;
  supplier_pan?: string | null;
  gstin_supplier?: string | null;
  msme_number?: string | null;
  buyer_name?: string | null;
  buyer_address?: string | null;
  buyer_state_code?: string | null;
  buyer_phone?: string | null;
  buyer_pan?: string | null;
  gstin_buyer?: string | null;
  transport?: string | null;
  agent?: string | null;
  reverse_charge?: boolean | null;
  hsn_summary?: Record<string, unknown>;
  subtotal?: number | null;
  taxable_total?: number | null;
  tax_total?: number | null;
  igst_total?: number | null;
  cgst_total?: number | null;
  sgst_total?: number | null;
  round_off?: number | null;
  total?: number | null;
  amount_in_words?: string | null;
  freight_amount?: number | null;
  freight_label?: string | null;
  bank_details?: { account_name?: string | null; bank_name?: string | null; branch?: string | null; account_number?: string | null; ifsc?: string | null } | null;
  terms?: string | null;
  line_items?: Array<Record<string, unknown>>;
  all_lines?: Array<Record<string, unknown>>;
  structured_invoice?: Record<string, unknown>;
  summary?: Record<string, unknown>;
  product_attributes?: Record<string, unknown>;
  extracted_text?: string | null;
  fields?: Record<string, unknown>;
  contract?: "purchase_invoice_v1";
  document_reference?: string;
  quality_issues?: string[];
  reconciliation?: Array<{ field: string; message: string }>;
  review_holds?: Array<{ field: string; message: string }>;
  posting_blocked?: boolean;
};

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const INVOICE_TYPES = new Set(Array.from(IMAGE_TYPES).concat("application/pdf"));
const DOCUMENT_TYPES = new Set(Array.from(IMAGE_TYPES).concat("application/pdf", "text/plain"));

const logPath = () => path.join(process.cwd(), ".satvaseekr", "ocr-requests.jsonl");

function allowedTypes(kind: OCRKind) {
  if (kind === "product_photo") return IMAGE_TYPES;
  if (kind === "document") return DOCUMENT_TYPES;
  return INVOICE_TYPES;
}

function guessMimeFromName(name?: string | null) {
  const lower = (name || "").toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".txt")) return "text/plain";
  return "application/octet-stream";
}

function dataUrlMime(value: string) {
  const match = value.match(/^data:([^;,]+)[;,]/);
  return match?.[1] || "application/octet-stream";
}

function dataUrlByteLength(value: string) {
  const [, payload = ""] = value.split(",", 2);
  if (value.includes(";base64,")) return Buffer.from(payload, "base64").byteLength;
  return Buffer.from(decodeURIComponent(payload)).byteLength;
}

function dataUrlBytes(value: string) {
  const [, payload = ""] = value.split(",", 2);
  if (value.includes(";base64,")) return Buffer.from(payload, "base64");
  return Buffer.from(decodeURIComponent(payload));
}

function bufferToDataUrl(buffer: Buffer, mimeType: string) {
  return `data:${mimeType};base64,${buffer.toString("base64")}`;
}

function readOutputText(payload: unknown) {
  const data = payload as { output_text?: string; output?: Array<{ content?: Array<{ text?: string }> }> };
  if (data.output_text) return data.output_text;
  return data.output?.flatMap((item) => item.content ?? []).map((part) => part.text).filter(Boolean).join("\n") ?? "";
}

function parseJSON(text: string) {
  try {
    return JSON.parse(text);
  } catch {
    const match = text.match(/\{[\s\S]*\}/);
    if (!match) return {};
    try {
      return JSON.parse(match[0]);
    } catch {
      return {};
    }
  }
}

function toNumber(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Number(value.replace(/,/g, "").replace(/[^\d.-]/g, ""));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function promptFor(kind: OCRKind) {
  if (kind === "invoice") {
    return [
      "You are extracting a supplier invoice for a retail or wholesale business of any product category, including textiles and garments (Indian GST tax invoices, packing slips, bills, delivery challans).",
      "Separate actual goods/items from charges, taxes, discounts, round-off, totals, notes, bank details, and terms.",
      "Only goods/items belong in product lines. Do not put freight, tax, round-off, subtotal, net amount, bank details, or terms into product lines.",
      "Return structured JSON with line_type for every row in the lines array.",
      "line_type must be one of: product, charge, tax, discount, roundoff, total, note, ignored.",
      "Preserve original text in description fields. Mark uncertainty with confidence (high|medium|low). Do not guess missing values. Do not invent product lines.",
      "If unsure about a row, set needs_review=true.",
      "Read the full document: supplier header, buyer/consignee, ship_to if different, transport, item table, freight/charges, tax summary, HSN table, bank details, amount in words.",
      "Dates: return invoice_date as ISO YYYY-MM-DD (Indian DD/MM/YYYY invoices use day-first). GSTIN must be 15 characters uppercase.",
      "For interstate invoices use igst; for intrastate use cgst/sgst.",
      "If freight appears separately (e.g. FREIGHT ON SALE), include it as a lines row with line_type=charge and charge_type=freight; also set freight_amount.",
      "Extract an invoice-level discount separately as summary.discount_total. Do not fold it into a product description or silently drop it.",
      "Return JSON with nested objects:",
      "supplier {name,gstin,pan,address,phone,email}, buyer {name,gstin,address}, ship_to {name,gstin,address},",
      "invoice {document_type, invoice_number, invoice_date, transport, agent, notes},",
      "lines [{line_type, description, supplier_item_code, hsn_sac, quantity, unit, rate, discount_percent, discount_amount, tax_rate, tax_amount, taxable_amount, line_total, charge_type, confidence, needs_review}],",
      "summary {subtotal, taxable_total, charges_total, discount_total, tax_total, cgst_total, sgst_total, igst_total, round_off, net_amount},",
      "hsn_summary keyed by HSN, bank_details {account_name,bank_name,branch,account_number,ifsc}, terms, confidence (0-1).",
      "Human review is always required.",
    ].join(" ");
  }
  if (kind === "product_photo") {
    throw new Error('Product photos use VISUAL_ONLY surface analysis, never OCR.');
  }
  return [
    "You are threadflo's document OCR service.",
    "Extract readable text and important fields. Return JSON with document_type, extracted_text, fields, confidence, notes.",
    "Never invent missing values. Human review is always required.",
  ].join(" ");
}

function openAiApiKey() {
  return process.env.OPENAI_API_KEY?.trim() || "";
}

export function getOCRProviderStatus() {
  const openai = Boolean(openAiApiKey());
  const google = Boolean(process.env.GOOGLE_DOCUMENT_AI_KEY);
  const aws = Boolean(process.env.AWS_TEXTRACT_KEY);
  return {
    configured: openai,
    provider: openai ? "openai" : "none",
    providers_detected: {
      openai,
      google_document_ai_key_present: google,
      aws_textract_key_present: aws,
    },
    message: openai
      ? "OCR is configured server-side."
      : "Invoice AI reader is not configured. You can still enter invoice manually.",
  };
}

export async function readMonthlyOCRUsage(businessGroupId?: string | null) {
  try {
    const raw = await readFile(logPath(), "utf8");
    const month = new Date().toISOString().slice(0, 7);
    return raw.split("\n").filter(Boolean).map((line) => {
      try {
        return JSON.parse(line) as { business_group_id?: string | null; created_at?: string };
      } catch {
        return null;
      }
    }).filter((row) => row && (!businessGroupId || row.business_group_id === businessGroupId) && row.created_at?.startsWith(month)).length;
  } catch {
    return 0;
  }
}

async function logOCRRequest(row: Record<string, unknown>) {
  try {
    const dir = path.dirname(logPath());
    await mkdir(dir, { recursive: true });
    await appendFile(logPath(), `${JSON.stringify({ created_at: new Date().toISOString(), ...row })}\n`, "utf8");
  } catch {
    // Logging is best-effort; OCR should not fail because a local log cannot be written.
  }
}

async function resolveRelativeUpload(mediaUrl: string) {
  const clean = mediaUrl.replace(/^\/+/, "");
  const filePath = path.join(process.cwd(), "public", clean);
  const buffer = await readFile(filePath);
  const mimeType = guessMimeFromName(filePath);
  return { mediaUrl: bufferToDataUrl(buffer, mimeType), mimeType, fileSize: buffer.byteLength };
}

async function resolveRemoteUrl(mediaUrl: string) {
  const response = await fetch(mediaUrl, {signal: AbortSignal.timeout(30000)});
  if (!response.ok) throw new Error(`Could not fetch OCR media (${response.status}).`);
  const buffer = Buffer.from(await response.arrayBuffer());
  const mimeType = response.headers.get("content-type")?.split(";")[0]?.trim() || guessMimeFromName(mediaUrl);
  return { mediaUrl: bufferToDataUrl(buffer, mimeType), mimeType, fileSize: buffer.byteLength };
}

export async function resolveMediaSource(source: OCRSource): Promise<OCRSource> {
  if (source.mediaUrl.startsWith("data:")) return source;
  if (source.mediaUrl.startsWith("/uploads/") || source.mediaUrl.startsWith("uploads/")) {
    const resolved = await resolveRelativeUpload(source.mediaUrl);
    return { ...source, mediaUrl: resolved.mediaUrl, mimeType: source.mimeType || resolved.mimeType, fileSize: resolved.fileSize };
  }
  if (source.mediaUrl.startsWith("http://") || source.mediaUrl.startsWith("https://")) {
    const resolved = await resolveRemoteUrl(source.mediaUrl);
    return { ...source, mediaUrl: resolved.mediaUrl, mimeType: source.mimeType || resolved.mimeType, fileSize: resolved.fileSize };
  }
  return source;
}

export async function sourceFromFormData(form: FormData, kind: OCRKind): Promise<OCRSource> {
  const file = form.get("file");
  if (!(file instanceof File)) {
    throw new Error("Please upload an invoice file first.");
  }
  if (!file.size) {
    throw new Error("The uploaded invoice file is empty.");
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const mimeType = file.type || guessMimeFromName(file.name);

  if (process.env.NODE_ENV === "development") {
    console.info("[ocr] multipart upload", {
      kind,
      fileName: file.name,
      mimeType,
      fileSize: file.size,
    });
  }

  return validateSource({
    mediaId: String(form.get("mediaId") || randomUUID()),
    mediaUrl: bufferToDataUrl(buffer, mimeType),
    mimeType,
    fileName: file.name,
    fileSize: file.size,
    notes: String(form.get("notes") || ""),
    businessGroupId: String(form.get("businessGroupId") || ""),
    actorUserId: String(form.get("actorUserId") || ""),
  }, kind);
}

export async function sourceFromJsonBody(body: Partial<OCRSource>, kind: OCRKind): Promise<OCRSource> {
  let mediaUrl = body.mediaUrl || "";
  let mimeType = body.mimeType || (mediaUrl.startsWith("data:") ? dataUrlMime(mediaUrl) : guessMimeFromName(body.fileName));
  let fileSize = Number(body.fileSize || 0);

  if (process.env.NODE_ENV === "development") {
    console.info("[ocr] json upload", {
      kind,
      hasMediaUrl: Boolean(mediaUrl),
      mimeType: mimeType || null,
      fileSize: fileSize || null,
      fileName: body.fileName || null,
    });
  }

  if (!mediaUrl) {
    throw new Error("Please upload an invoice file first.");
  }

  if (mediaUrl.startsWith("/uploads/")) {
    const resolved = await resolveRelativeUpload(mediaUrl);
    mediaUrl = resolved.mediaUrl;
    mimeType = body.mimeType || resolved.mimeType;
    fileSize = resolved.fileSize;
  }

  if (mediaUrl.startsWith("data:")) {
    mimeType = dataUrlMime(mediaUrl);
    fileSize = dataUrlByteLength(mediaUrl);
  }

  return validateSource({
    mediaId: body.mediaId || randomUUID(),
    mediaUrl,
    mimeType,
    fileName: body.fileName || null,
    fileSize,
    notes: body.notes || null,
    businessGroupId: body.businessGroupId || null,
    actorUserId: body.actorUserId || null,
  }, kind);
}

export async function sourceFromRequest(request: Request, kind: OCRKind): Promise<OCRSource> {
  const contentType = request.headers.get("content-type") || "";

  if (contentType.includes("multipart/form-data")) {
    try {
      const form = await request.formData();
      return sourceFromFormData(form, kind);
    } catch (error) {
      if (process.env.NODE_ENV === "development") {
        console.error("[ocr] failed to parse multipart body", { kind, contentType, error });
      }
      throw new Error(
        error instanceof Error && error.message !== "Failed to parse body as FormData."
          ? error.message
          : "Invoice reader expected a file upload but received a different request.",
      );
    }
  }

  if (!contentType.includes("application/json")) {
    throw new Error("Invoice reader expected a file upload but received a different request.");
  }

  const body = await request.json() as Partial<OCRSource>;
  return sourceFromJsonBody(body, kind);
}

function validateSource(source: OCRSource, kind: OCRKind) {
  if (!source.mediaUrl) throw new Error("No OCR file or media URL supplied.");
  if (!allowedTypes(kind).has(source.mimeType)) {
    throw new Error(`Unsupported OCR file type: ${source.mimeType || "unknown"}.`);
  }
  if (source.fileSize > MAX_FILE_BYTES) {
    throw new Error("File is too large for OCR. Maximum size is 10 MB.");
  }
  if (!source.mediaUrl.startsWith("data:") && !source.mediaUrl.startsWith("https://") && !source.mediaUrl.startsWith("http://")) {
    throw new Error("OCR media must be an uploaded file, data URL, or public URL.");
  }
  return source;
}

async function runOpenAI(kind: OCRKind, source: OCRSource) {
  const model = process.env.OPENAI_OCR_MODEL || "gpt-4.1-mini";
  const filePart = source.mimeType === "application/pdf" || source.mimeType === "text/plain"
    ? { type: "input_file", filename: source.fileName || `satvaseekr-${kind}`, file_data: source.mediaUrl }
    : { type: "input_image", image_url: source.mediaUrl };

  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    signal: AbortSignal.timeout(90000),
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${openAiApiKey()}`,
    },
    body: JSON.stringify({
      model,
      input: [{
        role: "user",
        content: [
          { type: "input_text", text: promptFor(kind) },
          filePart,
        ],
      }],
    }),
  });

  if (!response.ok) throw new Error("Invoice reader is unavailable.");

  const parsed = parseJSON(readOutputText(await response.json())) as Record<string, unknown>;
  const confidence = toNumber(parsed.confidence) ?? 0;
  return { model, parsed, confidence };
}

export async function runOCR(kind: OCRKind, source: OCRSource): Promise<UniversalOCRResult> {
  const requestId = randomUUID();
  if(kind==='product_photo'){
    try{
      const resolved=await resolveMediaSource(source);
      const {decomposeImage}=await import('@/lib/visual-decomposition/engine');
      const result=await decomposeImage(dataUrlBytes(resolved.mediaUrl),{name:'Product photo',mime:resolved.mimeType});
      return {request_id:requestId,media_id:source.mediaId,provider:'none',model:'surface-v1',status:'extracted',kind,confidence:0,review_required:true,product_attributes:{surface_colors:result.surfaceAnalysis!.surfaces.map(s=>s.observedPhotoColor.dominantVisualFamily)},notes:'Visual surface colour candidates require review.'};
    }catch{return invalidOCRResult(kind,'Photo analysis unavailable. Original photo is retained.');}
  }
  const providerStatus = getOCRProviderStatus();

  if (!providerStatus.configured) {
    const result: UniversalOCRResult = {
      request_id: requestId,
      media_id: source.mediaId,
      provider: "none",
      status: "not_configured",
      kind,
      confidence: 0,
      review_required: true,
      error: providerStatus.message,
    };
    await logOCRRequest({ request_id: requestId, business_group_id: source.businessGroupId, kind, provider: "none", status: result.status, media_id: source.mediaId, mime_type: source.mimeType, file_size: source.fileSize });
    result.monthly_usage_count = await readMonthlyOCRUsage(source.businessGroupId);
    return result;
  }

  try {
    const resolved = await resolveMediaSource(source);
    if (kind === "invoice") {
      const bytes = dataUrlBytes(resolved.mediaUrl);
      const prepared = await prepareInvoiceImage(bytes, resolved.mimeType);
      if (prepared.unreadable) {
        const result: UniversalOCRResult = {
          request_id: requestId,
          media_id: source.mediaId,
          provider: "openai",
          status: "failed",
          kind,
          confidence: 0,
          review_required: true,
          quality_issues: prepared.issues,
          posting_blocked: true,
          document_reference: source.mediaId,
          error: "This photograph is too blurry to read. The file is kept. Enter the invoice manually.",
        };
        await logOCRRequest({ request_id: requestId, business_group_id: source.businessGroupId, kind, provider: "openai", status: result.status, media_id: source.mediaId, mime_type: source.mimeType, file_size: source.fileSize, error: result.error });
        result.monthly_usage_count = await readMonthlyOCRUsage(source.businessGroupId);
        return result;
      }
      const invoice = await documentExtractionService.extract([{ mime: prepared.mime, name: resolved.fileName || "invoice", bytes: prepared.buffer }]);
      const fields = invoiceToPurchaseFields(invoice, source.mediaId);
      const result: UniversalOCRResult = {
        request_id: requestId,
        media_id: source.mediaId,
        provider: "openai",
        model: process.env.OPENAI_OCR_MODEL || process.env.OPENAI_VISION_MODEL || "gpt-4.1-mini",
        status: "extracted",
        kind,
        confidence: invoice.confidence.overall,
        review_required: true,
        ...fields,
      };
      await logOCRRequest({ request_id: requestId, business_group_id: source.businessGroupId, actor_user_id: source.actorUserId, kind, provider: "openai", status: result.status, media_id: source.mediaId, mime_type: source.mimeType, file_size: source.fileSize, confidence: result.confidence });
      result.monthly_usage_count = await readMonthlyOCRUsage(source.businessGroupId);
      return result;
    }
    const { model, parsed, confidence } = await runOpenAI(kind, resolved);
    const normalized = {
        document_type: String(parsed.document_type || "") || null,
        extracted_text: String(parsed.extracted_text || "") || null,
        fields: typeof parsed.fields === "object" && parsed.fields ? parsed.fields as Record<string, unknown> : parsed,
      };
    const result: UniversalOCRResult = {
      request_id: requestId,
      media_id: source.mediaId,
      provider: "openai",
      model,
      status: "extracted",
      kind,
      confidence,
      review_required: true,
      ...normalized,
      notes: String((normalized as { notes?: string | null }).notes || parsed.notes || "Review OCR suggestions before saving."),
    };
    await logOCRRequest({ request_id: requestId, business_group_id: source.businessGroupId, actor_user_id: source.actorUserId, kind, provider: "openai", status: result.status, media_id: source.mediaId, mime_type: source.mimeType, file_size: source.fileSize, confidence });
    result.monthly_usage_count = await readMonthlyOCRUsage(source.businessGroupId);
    return result;
  } catch (error) {
    const result: UniversalOCRResult = {
      request_id: requestId,
      media_id: source.mediaId,
      provider: "openai",
      status: "failed",
      kind,
      confidence: 0,
      review_required: true,
      error: kind === "invoice" ? "The invoice could not be read. The file is kept. Enter the details manually." : "The file could not be read.",
    };
    await logOCRRequest({ request_id: requestId, business_group_id: source.businessGroupId, actor_user_id: source.actorUserId, kind, provider: "openai", status: result.status, media_id: source.mediaId, mime_type: source.mimeType, file_size: source.fileSize, error: result.error });
    result.monthly_usage_count = await readMonthlyOCRUsage(source.businessGroupId);
    return result;
  }
}

export function invalidOCRResult(kind: OCRKind, message: string): UniversalOCRResult {
  return {
    request_id: randomUUID(),
    media_id: "invalid-media",
    provider: "none",
    status: "invalid_file",
    kind,
    confidence: 0,
    review_required: true,
    error: message,
  };
}

const extractionCache = new ResultCache<UniversalOCRResult>();
/** Scope is derived by the route from verified auth, never multipart/JSON metadata. */
export async function runCachedOCR(kind: OCRKind, source: OCRSource, verifiedScope: string | null) {
  if (!verifiedScope || !source.mediaUrl.startsWith("data:")) return runOCR(kind, source);
  const digest = createHash("sha256").update(source.mimeType).update(dataUrlBytes(source.mediaUrl)).digest("hex");
  const key = JSON.stringify([kind==='product_photo'?'surface-v1':"invoice-review-v2", verifiedScope, kind, process.env.OPENAI_VISION_MODEL, process.env.OPENAI_OCR_MODEL, process.env.OPENAI_OCR_SERVICE_TIER, digest]);
  const result = await extractionCache.get(key, () => runOCR(kind, source), value => value.status === "extracted");
  return {...structuredClone(result), request_id: randomUUID(), media_id: source.mediaId, ...(result.document_reference ? {document_reference:source.mediaId} : {})};
}
