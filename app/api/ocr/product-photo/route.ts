import { NextResponse } from "next/server";
import { invalidOCRResult, runOCR, sourceFromRequest } from "@/lib/server/ocr-service";

export async function POST(request: Request) {
  try {
    const source = await sourceFromRequest(request, "product_photo");
    const result = await runOCR("product_photo", source);
    const status = result.status === "invalid_file" ? 400 : result.status === "not_configured" ? 503 : 200;
    return NextResponse.json(result, { status });
  } catch (error) {
    return NextResponse.json(
      invalidOCRResult("product_photo", error instanceof Error ? error.message : "Product photo OCR failed."),
      { status: 400 },
    );
  }
}
