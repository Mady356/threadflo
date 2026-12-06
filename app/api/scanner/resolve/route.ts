import { NextResponse } from "next/server";
import { canAccessFunction } from "@/lib/function-access";
import {
  resolveCandidates,
  type Candidate,
  type RelatedJob,
} from "@/lib/scanner/identity";
import { jobScanQuery } from "@/lib/production/presentation";
import { AuthError } from "@/lib/server/auth";
import { requireOperationalActor } from "@/lib/server/operational/authz";
import {
  productionAccess,
  productionActor,
  productionJobDetail,
  productionLocalDB,
} from "@/lib/server/production-workspace";
import {
  allowedEntities,
  salesActor,
  UUID,
} from "@/lib/server/sales-workspace";
import { salesLocalDB } from "@/lib/server/sales-database";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const headers = { "Cache-Control": "private, no-store" };
export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const workflow = url.searchParams.get("workflow"),
      entity = url.searchParams.get("entity") || "";
    const location = url.searchParams.get("location") || null,
      raw = url.searchParams.get("code") || "";
    if (
      !["production", "find", "sales"].includes(workflow || "") ||
      !UUID.test(entity) ||
      !raw ||
      raw.length > 500 ||
      (location && !UUID.test(location)) ||
      (workflow === "sales" && !location)
    )
      throw new AuthError("Invalid scanner scope or code.", 400);
    const production = workflow === "production",
      sales = workflow === "sales";
    const db = production ? productionLocalDB() : salesLocalDB();
    const actor = production
      ? await productionActor(request)
      : sales || db
        ? await salesActor()
        : await requireOperationalActor();
    const access = production
      ? await productionAccess(actor, entity)
      : undefined;
    if (sales && !(await allowedEntities(actor)).includes(entity))
      throw new AuthError("Branch is unavailable.", 403);
    if (!production && !sales) {
      if (!canAccessFunction(actor.role, "view_product_passport"))
        throw new AuthError("Item records are unavailable.", 403);
      const admin = db ? null : createSupabaseAdminClient();
      const branch = db
        ? (
            await db.query(
              "select id from company_entities where id=$1 and business_group_id=$2",
              [entity, actor.businessGroupId],
            )
          ).rows[0]
        : await admin!
            .from("company_entities")
            .select("id")
            .eq("id", entity)
            .eq("business_group_id", actor.businessGroupId)
            .maybeSingle()
            .throwOnError()
            .then((r) => r.data);
      const grant = db
        ? (
            await db.query(
              "select permissions from entity_access where user_id=$1 and company_entity_id=$2",
              [actor.userId, entity],
            )
          ).rows[0]
        : await admin!
            .from("entity_access")
            .select("permissions")
            .eq("user_id", actor.userId)
            .eq("company_entity_id", entity)
            .maybeSingle()
            .throwOnError()
            .then((r) => r.data);
      if (
        !branch ||
        grant?.permissions?.view === false ||
        grant?.permissions?.view_product_passport === false ||
        (!["owner", "admin", "manager"].includes(actor.role) &&
          grant?.permissions?.view !== true)
      )
        throw new AuthError("Branch is unavailable.", 403);
    }
    let needle = raw;
    if (production && /^THREADFLO JOB /i.test(raw))
      needle = jobScanQuery(raw).reference || raw;
    if (/^(?:https?:\/\/|\/)/i.test(raw)) {
      const link = new URL(raw, url.origin);
      if (link.origin === url.origin) {
        const product = link.pathname.match(/^\/products\/([^/]+)\/?$/);
        if (product) needle = decodeURIComponent(product[1]);
        else if (production && jobScanQuery(raw).id)
          needle = jobScanQuery(raw).id!;
      }
    }
    const args = {
      p_group: actor.businessGroupId,
      p_entity: entity,
      p_location: location,
      p_code: needle,
      p_production: production,
      p_user: actor.userId,
    };
    const rows: Candidate[] = db
      ? (
          await db.query(
            "select public.scanner_label_candidates($1,$2,$3,$4,$5,$6) rows",
            Object.values(args),
          )
        ).rows[0].rows
      : (
          await createSupabaseAdminClient()
            .rpc("scanner_label_candidates", args)
            .throwOnError()
        ).data;
    const visible: Candidate[] = [];
    for (const row of rows) {
      if (row.kind === "job") {
        try {
          await productionJobDetail(actor, entity, row.id, access);
        } catch (e) {
          if (e instanceof AuthError && [403, 404].includes(e.status)) continue;
          throw e;
        }
      }
      visible.push(row);
    }
    const result = resolveCandidates(visible);
    if (
      production &&
      url.searchParams.get("related") === "1" &&
      result.kind === "match" &&
      result.record.kind !== "job"
    ) {
      try {
        const args = {
          p_group: actor.businessGroupId,
          p_entity: entity,
          p_product: result.record.productId,
          p_user: actor.userId,
        };
        const ids: { id: string }[] = db
          ? (
              await db.query(
                "select * from public.scanner_related_jobs($1,$2,$3,$4)",
                Object.values(args),
              )
            ).rows
          : (
              await createSupabaseAdminClient()
                .rpc("scanner_related_jobs", args)
                .throwOnError()
            ).data;
        const jobs: RelatedJob[] = [];
        for (const { id } of ids) {
          try {
            const { job, workers } = await productionJobDetail(
              actor,
              entity,
              id,
              access,
            );
            jobs.push({
              id,
              reference: job.reference,
              status: job.status,
              process: job.process,
              worker: workers.find((w: { id: string }) => w.id === job.worker)
                ?.name,
            });
          } catch (e) {
            if (!(e instanceof AuthError && [403, 404].includes(e.status)))
              throw e;
          }
        }
        result.jobs = jobs;
      } catch {
        // Related history can be unavailable while the item itself is readable.
        result.jobsUnavailable = true;
      }
    }
    return NextResponse.json(result, { headers });
  } catch (e) {
    return NextResponse.json(
      {
        error: e instanceof AuthError ? e.message : "Could not check the code.",
      },
      { status: e instanceof AuthError ? e.status : 503, headers },
    );
  }
}
