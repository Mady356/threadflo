import { NextResponse } from "next/server";
import { invalidOCRResult, runOCR, sourceFromRequest, type OCRKind } from "@/lib/server/ocr-service";

const KINDS = new Set<OCRKind>(["invoice", "product_photo", "document"]);

function resolveKind(request: Request, formKind?: FormDataEntryValue | null): OCRKind {
  const url = new URL(request.url);
  const fromQuery = url.searchParams.get("kind");
  if (fromQuery && KINDS.has(fromQuery as OCRKind)) return fromQuery as OCRKind;
  if (typeof formKind === "string" && KINDS.has(formKind as OCRKind)) return formKind as OCRKind;
  return "invoice";
}

export async function POST(request: Request) {
  try {
    const contentType = request.headers.get("content-type") || "";
    let kind: OCRKind = "invoice";
    if (contentType.includes("multipart/form-data")) {
      const form = await request.formData();
      kind = resolveKind(request, form.get("kind"));
      const replay = new Request(request.url, {
        method: "POST",
        headers: request.headers,
        body: form,
      });
      const source = await sourceFromRequest(replay, kind);
      const result = await runOCR(kind, source);
      const status = result.status === "invalid_file" ? 400 : result.status === "not_configured" ? 503 : 200;
      return NextResponse.json(result, { status });
    }

    const body = await request.json() as { kind?: OCRKind };
    kind = body.kind && KINDS.has(body.kind) ? body.kind : resolveKind(request, null);
    const replay = new Request(request.url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const source = await sourceFromRequest(replay, kind);
    const result = await runOCR(kind, source);
    const status = result.status === "invalid_file" ? 400 : result.status === "not_configured" ? 503 : 200;
    return NextResponse.json(result, { status });
  } catch (error) {
    return NextResponse.json(
      invalidOCRResult("invoice", error instanceof Error ? error.message : "OCR failed."),
      { status: 400 },
    );
  }
}
