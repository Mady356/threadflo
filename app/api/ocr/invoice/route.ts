import { NextResponse } from "next/server";
import type { InvoiceOCRResult } from "@/lib/os-ai";

type OCRRequest = {
  mediaId?: string;
  mediaUrl?: string | null;
  notes?: string | null;
};

const hasUsableImage = (url?: string | null) => {
  if (!url) return false;
  return url.startsWith("data:image/") || url.startsWith("https://") || url.startsWith("http://");
};

const manualFallback = (mediaId: string, notes?: string | null): InvoiceOCRResult => ({
  media_id: mediaId,
  provider: "manual",
  status: "manual_fallback",
  supplier_guess: null,
  subtotal: null,
  tax_total: null,
  total: null,
  line_items: [],
  confidence: 0,
  review_required: true,
  notes: notes || "OCR assist is available only when a real image URL or data URL is attached. Manual review remains the workflow source of truth.",
});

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
    return match ? JSON.parse(match[0]) : {};
  }
}

export async function POST(request: Request) {
  const body = (await request.json()) as OCRRequest;
  const mediaId = body.mediaId || "unknown-media";
  const model = process.env.OPENAI_OCR_MODEL || "gpt-4.1-mini";

  if (!process.env.OPENAI_API_KEY || !hasUsableImage(body.mediaUrl)) {
    return NextResponse.json(manualFallback(mediaId, body.notes));
  }

  try {
    const prompt = [
      "You are an OCR assistant for Satvaseekr, an Indian ethnic wear workflow OS.",
      "Extract supplier invoice fields from this image.",
      "Return only compact JSON with keys:",
      "invoice_number, invoice_date, supplier_guess, gstin_supplier, gstin_buyer, hsn_summary, subtotal, tax_total, total, line_items, confidence, review_required, notes.",
      "Line items should include raw_description, quantity, unit, rate, hsn_code, gst_rate, line_total when visible.",
      "Never invent missing values. Use null when uncertain. Always set review_required true.",
    ].join(" ");

    const response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + process.env.OPENAI_API_KEY,
      },
      body: JSON.stringify({
        model,
        input: [{
          role: "user",
          content: [
            { type: "input_text", text: prompt },
            { type: "input_image", image_url: body.mediaUrl },
          ],
        }],
      }),
    });

    if (!response.ok) {
      return NextResponse.json({
        ...manualFallback(mediaId),
        status: "failed",
        error: await response.text(),
      }, { status: 200 });
    }

    const parsed = parseJSON(readOutputText(await response.json()));
    return NextResponse.json({
      media_id: mediaId,
      model,
      provider: "openai",
      status: "extracted",
      ...parsed,
      review_required: true,
    } satisfies InvoiceOCRResult);
  } catch (error) {
    return NextResponse.json({
      ...manualFallback(mediaId),
      status: "failed",
      error: error instanceof Error ? error.message : "Unknown OCR error",
    });
  }
}
