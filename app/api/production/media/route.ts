import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import {
  productionActor,
  productionScope,
  productionRows,
  productionLocalDB,
} from "@/lib/server/production-workspace";
import { AuthError } from "@/lib/server/auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { sniffedMime } from "@/lib/server/invoice-upload";
import { boundedBody } from "@/lib/server/vision-storage";
import { UUID } from "@/lib/server/sales-workspace";
import { assertDraftVisible, visibleProductionJob } from "@/lib/server/store-record-visibility";
export const runtime = "nodejs";
const EVIDENCE_BUCKET = "threadflo-production-private";
function failure(e: unknown) {
  return NextResponse.json(
    {
      error:
        e instanceof AuthError
          ? e.message
          : "The private reference could not be saved or opened.",
    },
    { status: e instanceof AuthError ? e.status : 503 },
  );
}
export async function POST(request: Request) {
  try {
    const actor = await productionActor(request),
      url = new URL(request.url),
      entity = url.searchParams.get("entity") || "",
      job = url.searchParams.get("job") || "",
      // A photo of what came back. The issued references themselves stay locked.
      receipt = url.searchParams.get("for") === "receipt";
    await productionScope(actor, entity, receipt ? "receive" : "issue");
    if (!UUID.test(job))
      throw new AuthError("Save this job before adding a reference", 400);
    const [existing] = await productionRows("production_jobs", {
      id: job,
      business_group_id: actor.businessGroupId,
      company_entity_id: entity,
    });
    if (!existing?.workspace) throw new AuthError("Job not found", 404);
    assertDraftVisible(visibleProductionJob(actor.userId, existing));
    if (receipt ? existing.workspace.status !== "active" : existing.workspace.status !== "draft")
      throw new AuthError(receipt ? "This job is already complete." : "Original issued references are locked. Use the linked Production Order's approved Request change flow.", 409);
    if (
      Number(request.headers.get("content-length") || 0) >
      10 * 1024 * 1024 + 65536
    )
      throw new AuthError("Use a reference up to 10 MB", 413);
    const form = await (
        await boundedBody(request, 10 * 1024 * 1024 + 65536)
      ).formData(),
      file = form.get("file");
    if (
      !(file instanceof File) ||
      file.size <= 0 ||
      file.size > 10 * 1024 * 1024
    )
      throw new AuthError("Use an image or PDF up to 10 MB", 400);
    const bytes = Buffer.from(await file.arrayBuffer()),
      mime = sniffedMime(bytes);
    if (!mime || (receipt && mime === "application/pdf")) throw new AuthError(receipt ? "Choose a JPEG, PNG or WebP photo" : "Choose JPEG, PNG, WebP or PDF", 400);
    const id = randomUUID(),
      path = `business/${actor.businessId}/production/${job}/${id}`,
      local = productionLocalDB(),
      metadata: Record<string, unknown> = {
        job,
        entity,
        bucket: EVIDENCE_BUCKET,
        objectPath: path,
      };
    if (local) metadata.localFixtureBytes = bytes.toString("base64");
    else {
      const result = await createSupabaseAdminClient()
        .storage.from(EVIDENCE_BUCKET)
        .upload(path, bytes, { contentType: mime, upsert: false });
      if (result.error)
        throw new AuthError(
          "Private storage unavailable; reference was not attached",
          503,
        );
    }
    const asset = {
      id,
      business_group_id: actor.businessGroupId,
      uploaded_by: actor.userId,
      media_type: mime === "application/pdf" ? "pdf" : "image",
      storage_url: path,
      file_name: file.name.slice(0, 160),
      mime_type: mime,
      file_size: file.size,
      purpose: "job_issue",
      source: "upload",
      metadata,
    };
    if (local) {
      await local.query(
        "insert into media_assets(id,business_group_id,uploaded_by,media_type,storage_url,file_name,mime_type,file_size,purpose,source,metadata) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
        Object.values(asset),
      );
    } else {
      const { error } = await createSupabaseAdminClient()
        .from("media_assets")
        .insert(asset);
      if (error)
        throw new AuthError(
          "Could not attach reference metadata; retry the upload",
          503,
        );
    }
    return NextResponse.json(
      { url: `/api/production/media?id=${id}`, id, name: asset.file_name },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return failure(e);
  }
}
export async function GET(request: Request) {
  try {
    const actor = await productionActor(request),
      id = new URL(request.url).searchParams.get("id") || "";
    if (!UUID.test(id)) throw new AuthError("Reference not found", 404);
    const [asset] = await productionRows("media_assets", {
      id,
      business_group_id: actor.businessGroupId,
    });
    if (!asset || asset.purpose !== "job_issue" || !asset.metadata?.job)
      throw new AuthError("Reference not found", 404);
    await productionScope(actor, asset.metadata.entity, "issue");
    const jobs = await productionRows("production_jobs", {
      ...(asset.metadata.salesVisit ? {} : { id: asset.metadata.job }),
      business_group_id: actor.businessGroupId,
      company_entity_id: asset.metadata.entity,
    });
    const job = asset.metadata.salesVisit
      ? jobs.find(
          (candidate) =>
            candidate.workspace?.salesVisitId === asset.metadata.salesVisit &&
            candidate.workspace.references?.includes(
              `/api/production/media?id=${id}`,
            ),
        )
      : jobs[0];
    if (!job?.workspace) throw new AuthError("Reference not found", 404);
    assertDraftVisible(visibleProductionJob(actor.userId, job));
    let bytes: Buffer;
    if (productionLocalDB())
      bytes = Buffer.from(asset.metadata.localFixtureBytes || "", "base64");
    else {
      const { data, error } = await createSupabaseAdminClient()
        .storage.from(EVIDENCE_BUCKET)
        .download(asset.storage_url);
      if (error || !data) throw new AuthError("Reference unavailable", 404);
      bytes = Buffer.from(await data.arrayBuffer());
    }
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        "Content-Type": asset.mime_type,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  } catch (e) {
    return failure(e);
  }
}
