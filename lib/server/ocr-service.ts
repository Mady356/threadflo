import { appendFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { normalizeIndianInvoicePayload, type NormalizedInvoiceOCR } from "@/lib/invoice-ocr";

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
  bank_details?: NormalizedInvoiceOCR["bank_details"];
  terms?: string | null;
  line_items?: Array<Record<string, unknown>>;
  product_attributes?: Record<string, unknown>;
  extracted_text?: string | null;
  fields?: Record<string, unknown>;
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

function normalizeInvoicePayload(payload: Record<string, unknown>) {
  const normalized = normalizeIndianInvoicePayload(payload);
  return {
    ...normalized,
    line_items: normalized.line_items.map((line) => ({ ...line })),
  };
}

function promptFor(kind: OCRKind) {
  if (kind === "invoice") {
    return [
      "You are Satvaseekr's invoice OCR for Indian GST tax invoices and packing slips (saree/lehenga/kurta suppliers).",
      "Read the full document carefully: seller header, buyer/consignee, transport, item table, freight, tax summary, HSN table, bank details, amount in words.",
      "Extract only visible values. Never invent missing fields. Use null when uncertain.",
      "Dates: return invoice_date as ISO YYYY-MM-DD (Indian DD/MM/YYYY invoices use day-first).",
      "GSTIN must be 15 characters uppercase. PAN is 10 characters.",
      "For interstate invoices use igst_rate/igst_total; for intrastate use cgst_rate/sgst_rate.",
      "line_items: every product row with item_code, raw_description, note, hsn_code, quantity, unit, rate, discount_percent, taxable_amount, gst_rate, tax, line_total.",
      "If freight appears separately (e.g. FREIGHT ON SALE), set freight_amount and freight_label; do not double-count freight in line_items unless it is a table row.",
      "hsn_summary: object keyed by HSN with taxable_value, igst_rate, igst_amount (and cgst/sgst if present).",
      "Return JSON only with keys:",
      "document_type, supplier_name, supplier_address, supplier_phone, supplier_email, supplier_pan, gstin_supplier, msme_number,",
      "buyer_name, buyer_address, buyer_state_code, buyer_phone, buyer_pan, gstin_buyer,",
      "invoice_number, invoice_date, transport, agent, reverse_charge,",
      "line_items, freight_amount, freight_label, subtotal, taxable_total, tax_total, igst_total, cgst_total, sgst_total, round_off, total, amount_in_words,",
      "hsn_summary, bank_details {account_name,bank_name,branch,account_number,ifsc}, terms, notes, confidence.",
      "confidence is 0 to 1. Human review is always required.",
    ].join(" ");
  }
  if (kind === "product_photo") {
    return [
      "You are Satvaseekr's product photo OCR/tagging service.",
      "Describe visible garment facts only. Return JSON with product_attributes and confidence.",
      "product_attributes may include item_type, category, color, fabric, work_type, motif, condition, visible_text, suggested_notes.",
      "Never invent. Human review is always required.",
    ].join(" ");
  }
  return [
    "You are Satvaseekr's document OCR service.",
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
      : "OCR is not configured. Add OPENAI_API_KEY on the server to enable OCR.",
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
  const response = await fetch(mediaUrl);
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

export async function sourceFromRequest(request: Request, kind: OCRKind): Promise<OCRSource> {
  const contentType = request.headers.get("content-type") || "";
  if (contentType.includes("multipart/form-data")) {
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) throw new Error("No file uploaded for OCR.");
    const buffer = Buffer.from(await file.arrayBuffer());
    const mimeType = file.type || guessMimeFromName(file.name);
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

  const body = await request.json() as Partial<OCRSource>;
  let mediaUrl = body.mediaUrl || "";
  let mimeType = body.mimeType || (mediaUrl.startsWith("data:") ? dataUrlMime(mediaUrl) : guessMimeFromName(body.fileName));
  let fileSize = Number(body.fileSize || 0);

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

  if (!response.ok) {
    throw new Error(await response.text());
  }

  const parsed = parseJSON(readOutputText(await response.json())) as Record<string, unknown>;
  const confidence = toNumber(parsed.confidence) ?? 0;
  return { model, parsed, confidence };
}

export async function runOCR(kind: OCRKind, source: OCRSource): Promise<UniversalOCRResult> {
  const requestId = randomUUID();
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
    const { model, parsed, confidence } = await runOpenAI(kind, resolved);
    const normalized = kind === "invoice" ? normalizeInvoicePayload(parsed) : kind === "product_photo"
      ? { product_attributes: typeof parsed.product_attributes === "object" && parsed.product_attributes ? parsed.product_attributes as Record<string, unknown> : parsed }
      : {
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
      error: error instanceof Error ? error.message : "OCR failed.",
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
