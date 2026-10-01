import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { salesActor, requireVisit, UUID } from "@/lib/server/sales-workspace";
import { salesLocalDB } from "@/lib/server/sales-database";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { boundedBody } from "@/lib/server/vision-storage";
import { sniffedMime } from "@/lib/server/invoice-upload";
import { AuthError } from "@/lib/server/auth";
const bucket = "threadflo-production-private";
const fail = (e: unknown) =>
  NextResponse.json(
    {
      error:
        e instanceof AuthError ? e.message : "Private reference unavailable",
    },
    { status: e instanceof AuthError ? e.status : 503 },
  );
export async function POST(request: Request) {
  try {
    if (
      request.headers.get("origin") &&
      request.headers.get("origin") !== new URL(request.url).origin
    )
      throw new AuthError("Request not allowed", 403);
    const actor = await salesActor(true),
      visit = await requireVisit(
        actor,
        new URL(request.url).searchParams.get("visit") || "",
      );
    if (visit.status !== "active")
      throw new AuthError(
        "Issued references require an authorised amendment",
        409,
      );
    const form = await (
        await boundedBody(request, 10 * 1024 * 1024 + 65536)
      ).formData(),
      file = form.get("file");
    if (
      !(file instanceof File) ||
      file.size <= 0 ||
      file.size > 10 * 1024 * 1024
    )
      throw new AuthError("Choose an image or PDF up to 10 MB", 400);
    const bytes = Buffer.from(await file.arrayBuffer()),
      mime = sniffedMime(bytes);
    if (!mime) throw new AuthError("Choose JPEG, PNG, WebP or PDF", 400);
    const id = randomUUID(),
      path = `business/${actor.businessId}/sales/${visit.id}/${id}`,
      local = salesLocalDB(),
      metadata = {
        job: visit.id,
        salesVisit: visit.id,
        entity: visit.company_entity_id,
        bucket,
        objectPath: path,
        ...(local ? { localFixtureBytes: bytes.toString("base64") } : {}),
      };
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
    if (local)
      await local.query(
        "insert into media_assets(id,business_group_id,uploaded_by,media_type,storage_url,file_name,mime_type,file_size,purpose,source,metadata) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
        Object.values(asset),
      );
    else {
      const admin = createSupabaseAdminClient();
      const upload = await admin.storage
        .from(bucket)
        .upload(path, bytes, { contentType: mime, upsert: false });
      if (upload.error) throw Error("Storage unavailable");
      const result = await admin.from("media_assets").insert(asset);
      if (result.error) throw Error("Reference metadata failed");
    }
    return NextResponse.json({ url: `/api/sales/media?id=${id}` });
  } catch (e) {
    return fail(e);
  }
}
export async function GET(request: Request) {
  try {
    const actor = await salesActor(),
      id = new URL(request.url).searchParams.get("id") || "";
    if (!UUID.test(id)) throw new AuthError("Reference not found", 404);
    const local = salesLocalDB();
    let asset: any;
    if (local)
      asset = (
        await local.query(
          "select * from media_assets where id=$1 and business_group_id=$2",
          [id, actor.businessGroupId],
        )
      ).rows[0];
    else
      asset = (
        await createSupabaseAdminClient()
          .from("media_assets")
          .select("*")
          .eq("id", id)
          .eq("business_group_id", actor.businessGroupId)
          .maybeSingle()
      ).data;
    if (!asset?.metadata?.salesVisit)
      throw new AuthError("Reference not found", 404);
    await requireVisit(actor, asset.metadata.salesVisit);
    let bytes: Buffer;
    if (local)
      bytes = Buffer.from(asset.metadata.localFixtureBytes || "", "base64");
    else {
      const result = await createSupabaseAdminClient()
        .storage.from(bucket)
        .download(asset.storage_url);
      if (result.error || !result.data) throw Error("Reference unavailable");
      bytes = Buffer.from(await result.data.arrayBuffer());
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
    return fail(e);
  }
}
