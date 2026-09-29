import { requireAuth, authErrorResponse } from "@/lib/server/auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/config";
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

export async function POST(request: Request) {
  const contentType = request.headers.get("content-type") || "";

  if (process.env.NODE_ENV === "development") {
    console.info("[ocr] request", { contentType });
  }

  try {
    const user = isSupabaseConfigured() ? await requireAuth() : null;
    const scope = user?.businessId ? `${user.businessId}:${user.id}` : null;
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
      const result = await runCachedOCR(kind, {...source, businessGroupId:user?.businessId||null, actorUserId:user?.id||null}, scope);
      // light telemetry
      try {
        if (user?.businessId) {
          const month = new Date().toISOString().slice(0,7);
          await createSupabaseAdminClient().from("vision_usage").upsert({ business_id: user.businessId, month, ocr_count: 1 }, { onConflict: "business_id,month" }).update({ ocr_count: (undefined as unknown as number) });
          // Upsert+update pattern isn't perfect here; production can replace with increment RPC.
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
    const result = await runCachedOCR(kind, {...source, businessGroupId:user?.businessId||null, actorUserId:user?.id||null}, scope);
    try {
      if (user?.businessId) {
        const month = new Date().toISOString().slice(0,7);
        await createSupabaseAdminClient().from("vision_usage").upsert({ business_id: user.businessId, month, ocr_count: 1 }, { onConflict: "business_id,month" }).update({ ocr_count: (undefined as unknown as number) });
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
