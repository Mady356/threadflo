import { NextResponse } from "next/server";
import { getOCRProviderStatus, invalidOCRResult, runOCR, sourceFromFormData } from "@/lib/server/ocr-service";
import { isActor, operationalActor } from "@/lib/server/operational/route-guard";

export async function POST(request: Request) {
  const actor = await operationalActor();
  if (!isActor(actor)) return actor;
  const contentType = request.headers.get("content-type") || "";

  if (process.env.NODE_ENV === "development") {
    console.info("[invoices/read] request", { contentType });
  }

  if (!contentType.includes("multipart/form-data")) {
    return NextResponse.json(
      invalidOCRResult("invoice", "Invoice reader expected a file upload but received a different request."),
      { status: 400 },
    );
  }

  const providerStatus = getOCRProviderStatus();
  if (!providerStatus.configured) {
    return NextResponse.json(
      {
        ...invalidOCRResult("invoice", "Invoice AI reader is not configured. You can still enter invoice manually."),
        status: "not_configured",
      },
      { status: 503 },
    );
  }

  try {
    let form: FormData;
    try {
      form = await request.formData();
    } catch (error) {
      if (process.env.NODE_ENV === "development") {
        console.error("[invoices/read] formData parse failed", { contentType, error });
      }
      return NextResponse.json(
        invalidOCRResult("invoice", "Invoice reader expected a file upload but received a different request."),
        { status: 400 },
      );
    }

    const source = await sourceFromFormData(form, "invoice");
    const result = await runOCR("invoice", source);
    const status = result.status === "invalid_file" ? 400 : result.status === "not_configured" ? 503 : 200;
    return NextResponse.json(result, { status });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not read invoice. You can still enter the invoice manually.";
    return NextResponse.json(invalidOCRResult("invoice", message), { status: 400 });
  }
}
