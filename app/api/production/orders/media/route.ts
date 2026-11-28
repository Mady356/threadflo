import { NextResponse } from "next/server";
import {
  productionActor,
  productionAccess,
  productionLimitedRows,
  productionLocalDB,
} from "@/lib/server/production-workspace";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { UUID } from "@/lib/server/sales-workspace";
import {
  validExecutionAttachments,
  type ProductionOrder,
} from "@/lib/production/orders";
import {
  assertDraftVisible,
  visibleProductionJob,
} from "@/lib/server/store-record-visibility";
import { boundedBody } from "@/lib/server/vision-storage";
import {
  stagePlanMedia,
  PLAN_MEDIA_LIMIT,
} from "@/lib/server/production-plan-media";
export const runtime = "nodejs";
export async function POST(request: Request) {
  try {
    const actor = await productionActor(request),
      q = new URL(request.url).searchParams;
    const form = await (
        await boundedBody(request, PLAN_MEDIA_LIMIT + 65536)
      ).formData(),
      file = form.get("file");
    if (!(file instanceof File))
      throw new AuthError("Choose a reference file.", 400);
    return NextResponse.json(
      await stagePlanMedia(
        actor,
        q.get("entity") || "",
        q.get("order") || "",
        String(form.get("id") || ""),
        file,
      ),
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (e) {
    return authErrorResponse(e);
  }
}
/** Authorise by the actual plan or immutable issued snapshot, never an asset ID alone. */
export async function GET(request: Request) {
  try {
    const actor = await productionActor(request),
      q = new URL(request.url).searchParams,
      entity = q.get("entity") || "",
      order = q.get("order") || "",
      job = q.get("job") || "",
      id = q.get("id") || "",
      item = q.get("item");
    const list = q.get("view") === "references";
    const offset = Number(q.get("offset") || 0);
    await productionAccess(actor, entity, "save");
    if (
      (list ? !UUID.test(job) || Boolean(order || id || item) || !Number.isSafeInteger(offset) || offset < 0 : !UUID.test(id)) ||
      (!UUID.test(order) && !UUID.test(job)) ||
      (item !== null && !UUID.test(item))
    )
      throw new AuthError("Invalid instruction reference", 400);
    let plans: ProductionOrder[] = [];
    if (job) {
      const [row] = await productionLimitedRows(
        "production_jobs",
        {
          id: job,
          business_group_id: actor.businessGroupId,
          company_entity_id: entity,
        },
        { limit: 1 },
      );
      if (row) assertDraftVisible(visibleProductionJob(actor.userId, row));
      plans = (row?.workspace?.orderGroups || []).map((g: any) => g.snapshot);
    } else {
      const [row] = await productionLimitedRows(
        "production_orders",
        { id: order, business_id: actor.businessId, company_entity_id: entity },
        { limit: 1 },
      );
      if (row) plans = [row.document];
    }
    if (list) {
      const ids = [...new Set(plans.flatMap(plan =>
        plan.items.flatMap(item => item.instructions.attachmentIds)))];
      const page = ids.slice(offset, offset + 50);
      const assets = page.length ? await productionLimitedRows(
        "media_assets", { id: page, business_group_id: actor.businessGroupId },
        { columns: "id,file_name,mime_type,metadata", limit: page.length },
      ) : [];
      const files = assets.filter(asset => asset.metadata?.entity === entity &&
        asset.metadata?.bucket === "threadflo-production-private")
        .map(asset => ({ id: asset.id, name: asset.file_name, mime: asset.mime_type }));
      return NextResponse.json({ files, next: offset + page.length < ids.length ? offset + page.length : null },
        { headers: { "Cache-Control": "private, no-store" } });
    }
    // Execution uploads are not media_assets. Require the exact persisted claim
    // and immutable plan item; a source URL/UUID alone is never authorization.
    if (item) {
      const candidates = plans.flatMap((plan) =>
        plan.items
          .filter(
            (i) =>
              i.id === item &&
              validExecutionAttachments(i.instructions.executionAttachments) &&
              i.instructions.executionAttachments.some((a) => a.id === id),
          )
          .map((i) => ({ plan, item: i })),
      );
      if (candidates.length !== 1)
        throw new AuthError("Private execution instruction unavailable", 404);
      const candidate = candidates[0],
        descriptor = candidate.item.instructions.executionAttachments!.find(
          (a) => a.id === id,
        )!;
      const [claim] = await productionLimitedRows(
        "production_execution_attachment_claims",
        {
          business_id: actor.businessId,
          business_group_id: actor.businessGroupId,
          company_entity_id: entity,
          production_order_id: candidate.plan.id,
          production_item_id: item,
          asset_id: id,
        },
        { limit: 1 },
      );
      if (
        !claim ||
        JSON.stringify(Object.entries(claim.attachment).sort()) !==
          JSON.stringify(Object.entries(descriptor).sort())
      )
        throw new AuthError("Private execution instruction unavailable", 404);
      const [asset] = await productionLimitedRows(
        "sales_order_attachments",
        {
          id,
          business_id: actor.businessId,
          business_group_id: actor.businessGroupId,
          entity_id: entity,
          status: "stored",
        },
        { limit: 1 },
      );
      if (
        !asset ||
        descriptor.kind !== asset.kind ||
        descriptor.mime !== asset.mime ||
        descriptor.name !== asset.name ||
        descriptor.size !== asset.size
      )
        throw new AuthError("Private execution instruction unavailable", 404);
      let bytes: Uint8Array;
      if (productionLocalDB())
        bytes = new Uint8Array(
          Buffer.from(asset.local_fixture_bytes || "", "base64"),
        );
      else {
        const { data, error } = await createSupabaseAdminClient()
          .storage.from("threadflo-sales-private")
          .download(asset.object_path);
        if (error || !data)
          throw new AuthError("Private execution instruction unavailable", 503);
        bytes = new Uint8Array(await data.arrayBuffer());
      }
      return new NextResponse(new Uint8Array(bytes), {
        headers: {
          "Content-Type": asset.mime,
          "Cache-Control": "private, no-store",
          "Referrer-Policy": "no-referrer",
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "default-src 'none'; sandbox",
        },
      });
    }
    const [asset] = await productionLimitedRows(
      "media_assets",
      { id, business_group_id: actor.businessGroupId },
      { limit: 1 },
    );
    if (
      !asset ||
      asset.metadata?.entity !== entity ||
      asset.metadata?.bucket !== "threadflo-production-private"
    )
      throw new AuthError("Private instruction unavailable", 404);
    const attached = plans.some((p) =>
      p.items.some((i) => i.instructions.attachmentIds.includes(id)),
    );
    const ownStaged =
      !job &&
      !plans.length &&
      asset.uploaded_by === actor.userId &&
      asset.metadata?.productionPlan === order;
    if (!attached && !ownStaged)
      throw new AuthError("Private instruction unavailable", 404);
    let bytes: Uint8Array;
    if (productionLocalDB())
      bytes = new Uint8Array(
        Buffer.from(asset.metadata.localFixtureBytes || "", "base64"),
      );
    else {
      const { data, error } = await createSupabaseAdminClient()
        .storage.from("threadflo-production-private")
        .download(asset.storage_url);
      if (error || !data)
        throw new AuthError("Private reference unavailable", 503);
      bytes = new Uint8Array(await data.arrayBuffer());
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
    return authErrorResponse(e);
  }
}
