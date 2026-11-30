import {instrumentRoute} from '@/lib/server/performance';
import { authErrorResponse } from "@/lib/server/auth";
import { isActor, operationalActor } from "@/lib/server/operational/route-guard";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { NextResponse } from "next/server";
import { invalidOCRResult, runCachedOCR, sourceFromFormData, sourceFromJsonBody, type OCRKind } from "@/lib/server/ocr-service";

const KINDS = new Set<OCRKind>(["invoice", "product_photo", "document"]);

function resolveKind(request: Request, formKind?: FormDataEntryValue | null, bodyKind?: OCRKind | null): OCRKind {
  const url = new URL(request.url);
  const fromQuery = url.searchParams.get("kind");
  if (fromQuery && KINDS.has(fromQuery as OCRKind)) return fromQuery as OCRKind;
  if (typeof formKind === "string" && KINDS.has(formKind as OCRKind)) return formKind as OCRKind;
  if (bodyKind && KINDS.has(bodyKind)) return bodyKind;
  return "invoice";
}

async function handlePOST(request: Request) {
  const contentType = request.headers.get("content-type") || "";

  if (process.env.NODE_ENV === "development") {
    console.info("[ocr] request", { contentType });
  }

  try {
    const actor = await operationalActor();
    if (!isActor(actor)) return actor;
    const user = actor;
    const scope = user.businessId ? `${user.businessId}:${user.userId}` : null;
    let kind: OCRKind = "invoice";

    if (contentType.includes("multipart/form-data")) {
      let form: FormData;
      try {
        form = await request.formData();
      } catch (error) {
        if (process.env.NODE_ENV === "development") {
          console.error("[ocr] formData parse failed", { contentType, error });
        }
        return NextResponse.json(
          invalidOCRResult("invoice", "Invoice reader expected a file upload but received a different request."),
          { status: 400 },
        );
      }

      kind = resolveKind(request, form.get("kind"));
      const source = await sourceFromFormData(form, kind);
      const result = await runCachedOCR(kind, {...source, businessGroupId:user.businessId, actorUserId:user.userId}, scope);
      // light telemetry
      try {
        if (user?.businessId) {
          const month = new Date().toISOString().slice(0,7);
          await createSupabaseAdminClient().rpc("increment_ocr_usage", { p_business_id: user.businessId, p_month: month });
        }
      } catch { /* best effort */ }
      const status = result.status === "invalid_file" ? 400 : result.status === "not_configured" ? 503 : 200;
      return NextResponse.json(result, { status });
    }

    if (!contentType.includes("application/json")) {
      return NextResponse.json(
        invalidOCRResult("invoice", "Invoice reader expected a file upload but received a different request."),
        { status: 400 },
      );
    }

    const body = await request.json() as Partial<import("@/lib/server/ocr-service").OCRSource> & { kind?: OCRKind };
    kind = resolveKind(request, null, body.kind);
    const source = await sourceFromJsonBody(body, kind);
    const result = await runCachedOCR(kind, {...source, businessGroupId:user.businessId, actorUserId:user.userId}, scope);
    try {
      if (user?.businessId) {
        const month = new Date().toISOString().slice(0,7);
        await createSupabaseAdminClient().rpc("increment_ocr_usage", { p_business_id: user.businessId, p_month: month });
      }
    } catch { /* best effort */ }
    const status = result.status === "invalid_file" ? 400 : result.status === "not_configured" ? 503 : 200;
    return NextResponse.json(result, { status });
  } catch (error) {
    if (error instanceof Error && "status" in error) return authErrorResponse(error);
    const message = error instanceof Error ? error.message : "OCR failed.";
    return NextResponse.json(invalidOCRResult("invoice", message), { status: 400 });
  }
}

export const POST=instrumentRoute('invoice-ocr',handlePOST);
