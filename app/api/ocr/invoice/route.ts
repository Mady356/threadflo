import { NextResponse } from "next/server";
import { invalidOCRResult, runOCR, sourceFromRequest } from "@/lib/server/ocr-service";

export async function POST(request: Request) {
  try {
    const source = await sourceFromRequest(request, "invoice");
    const result = await runOCR("invoice", source);
    const status = result.status === "invalid_file" ? 400 : result.status === "not_configured" ? 503 : 200;
    return NextResponse.json(result, { status });
  } catch (error) {
    return NextResponse.json(
      invalidOCRResult("invoice", error instanceof Error ? error.message : "Invoice OCR failed."),
      { status: 400 },
    );
  }
}
