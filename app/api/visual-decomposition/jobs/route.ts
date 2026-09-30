import {instrumentRoute} from '@/lib/server/performance';
import { NextResponse } from "next/server";
import { VISION_LAB_BUSINESS } from "@/lib/server/visual-access";
import { createVisualJob, enqueueStoredImage } from "@/lib/server/visual-decomposition-jobs";
import { hostedVisualWrites, requireBusiness } from "@/lib/server/visual-request";

export const runtime = "nodejs";

const allowed = new Set(["image/jpeg", "image/png", "image/webp"]);

function jobResponse(job: { id: string; status: string; reused?: boolean; imageId?: string }) {
  return NextResponse.json({ id: job.id, status: job.status, reused: Boolean(job.reused), imageId: job.imageId || null, url: `/api/visual-decomposition/jobs/${job.id}` }, { status: 202, headers: { "Cache-Control": "no-store" } });
}

async function handlePOST(request: Request) {
  try {
    const origin = request.headers.get("origin");
    if (origin && origin !== new URL(request.url).origin) return NextResponse.json({ error: "Request not allowed" }, { status: 403 });
    const contentType = request.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      const body = await request.json().catch(() => null) as { imageId?: string; businessId?: string; retry?: boolean } | null;
      const access = await requireBusiness(body?.businessId || null);
      if (!access.businessId) return NextResponse.json({ error: "You do not have permission to analyse this photograph." }, { status: access.error || 401 });
      if (!body?.imageId) return NextResponse.json({ error: "Choose a JPEG, PNG or WebP image." }, { status: 400 });
      const job = await enqueueStoredImage(access.businessId, body.imageId, Boolean(body.retry));
      return job ? jobResponse(job) : NextResponse.json({ error: "Photograph not found" }, { status: 404 });
    }
    const form = await request.formData();
    const file = form.get("image");
    if (!(file instanceof File) || !allowed.has(file.type)) return NextResponse.json({ error: "Choose a JPEG, PNG or WebP image." }, { status: 400 });
    if (!file.size || file.size > 10 * 1024 * 1024) return NextResponse.json({ error: "Use an image up to 10 MB." }, { status: 413 });
    const access = await requireBusiness(typeof form.get("businessId") === "string" ? String(form.get("businessId")) : null);
    if (hostedVisualWrites() && !access.businessId) return NextResponse.json({ error: "Sign in to analyse this photograph." }, { status: access.error || 401 });
    if (access.error === 403) return NextResponse.json({ error: "You do not have permission to analyse this photograph." }, { status: 403 });
    const job = await createVisualJob(Buffer.from(await file.arrayBuffer()), { name: file.name.slice(0, 160), type: file.type }, { businessId: access.businessId || VISION_LAB_BUSINESS, productId: typeof form.get("productId") === "string" ? String(form.get("productId")) : null });
    return job ? jobResponse(job) : NextResponse.json({ error: "The image could not be read." }, { status: 400 });
  } catch { return NextResponse.json({ error: "The image could not be read." }, { status: 400 }); }
}

export const POST=instrumentRoute('visual-job-enqueue',handlePOST);
