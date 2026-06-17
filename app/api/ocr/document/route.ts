import { NextResponse } from "next/server";
import { invalidOCRResult, runOCR, sourceFromRequest } from "@/lib/server/ocr-service";

export async function POST(request: Request) {
  try {
    const source = await sourceFromRequest(request, "document");
    const result = await runOCR("document", source);
    const status = result.status === "invalid_file" ? 400 : result.status === "not_configured" ? 503 : 200;
    return NextResponse.json(result, { status });
  } catch (error) {
    return NextResponse.json(
      invalidOCRResult("document", error instanceof Error ? error.message : "Document OCR failed."),
      { status: 400 },
    );
  }
}
