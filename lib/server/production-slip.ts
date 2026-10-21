import { randomUUID } from "node:crypto";
import { AuthError } from "./auth";
import { productionLocalDB, productionRows, productionScope } from "./production-workspace";
import type { OperationalActor } from "./operational/authz";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { UUID } from "./sales-workspace";
import { extractJobSlip, type VisionFile } from "./vision-provider";
import { sniffedMime } from "./invoice-upload";
import { parseJobSlip, type JobSlip } from "@/lib/production/slip";

async function source(actor: OperationalActor, entity: string, job: string, asset: string) {
  await productionScope(actor, entity, "issue");
  if (!UUID.test(job) || !UUID.test(asset)) throw new AuthError("Choose a saved slip", 400);
  const [jobs, assets] = await Promise.all([
    productionRows("production_jobs", { id: job, business_group_id: actor.businessGroupId, company_entity_id: entity }),
    productionRows("media_assets", { id: asset, business_group_id: actor.businessGroupId }),
  ]);
  const file = assets[0];
  if (!jobs[0]?.workspace || !file || file.metadata?.job !== job || file.metadata?.entity !== entity || file.purpose !== "job_issue")
    throw new AuthError("Slip not found in this job", 404);
  if (!["image/jpeg", "image/png", "image/webp", "application/pdf"].includes(file.mime_type) || Number(file.file_size) > 10 * 1024 * 1024)
    throw new AuthError("Use a slip image or PDF up to 10 MB", 400);
  return file;
}
async function rpc(name: "claim_production_slip" | "finish_production_slip", args: Record<string, unknown>) {
  const local = productionLocalDB();
  if (local) return (await local.query(`select ${name}(${Object.keys(args).map((_, i) => `$${i + 1}`).join(",")}) result`, Object.values(args))).rows[0].result;
  const { data, error } = await createSupabaseAdminClient().rpc(name, args);
  if (error) throw new AuthError("Slip reading requires migration 069. Your saved source is unchanged.", 503);
  return data;
}
export async function savedSlipRead(actor: OperationalActor, entity: string, job: string, asset: string) {
  await source(actor, entity, job, asset);
  const local = productionLocalDB();
  const row = local ? (await local.query("select status,result,attempts,expires_at from production_slip_reads where asset_id=$1", [asset])).rows[0]
    : await createSupabaseAdminClient().from("production_slip_reads").select("status,result,attempts,expires_at").eq("asset_id", asset).maybeSingle().then(({ data, error }) => {
      if (error) throw new AuthError("Slip reading requires migration 069", 503); return data;
    });
  if (!row) return { status: "not_read" };
  return { status: row.status === "reading" && Date.parse(row.expires_at) < Date.now() ? "failed" : row.status,
    result: row.result ? parseJobSlip(row.result) : null, canRetry: row.attempts < 3 };
}
export async function readProductionSlip(actor: OperationalActor, entity: string, job: string, asset: string, retry = false,
  extractor: (file: VisionFile, signal?: AbortSignal) => Promise<JobSlip> = extractJobSlip) {
  const file = await source(actor, entity, job, asset);
  const local = productionLocalDB();
  // Fixtures never fall through to a paid/provider request, even if a key exists.
  if (local && extractor === extractJobSlip) throw new AuthError("Local preview uses mocked extraction only. Enter details manually.", 503);
  const lease = randomUUID();
  const claim = await rpc("claim_production_slip", { p_asset: asset, p_group: actor.businessGroupId, p_entity: entity, p_job: job, p_lease: lease, p_retry: retry });
  if (claim.status !== "claimed") return claim;
  try {
    let bytes: Buffer;
    if (local) bytes = Buffer.from(file.metadata.localFixtureBytes || "", "base64");
    else {
      const prefix = `business/${actor.businessId}/production/${job}/`;
      if (!file.storage_url.startsWith(prefix)) throw new AuthError("Invalid source location", 403);
      const { data, error } = await createSupabaseAdminClient().storage.from("threadflo-production-private").download(file.storage_url);
      if (error || !data) throw new Error("Source unavailable");
      bytes = Buffer.from(await data.arrayBuffer());
    }
    if (!bytes.length || bytes.length > 10 * 1024 * 1024 || sniffedMime(bytes) !== file.mime_type) throw new Error("Invalid source file");
    const result = parseJobSlip(await extractor({ bytes, mime: file.mime_type, name: file.mime_type === "application/pdf" ? "job-slip.pdf" : "job-slip" }, AbortSignal.timeout(90000)));
    if (!await rpc("finish_production_slip", { p_asset: asset, p_lease: lease, p_result: result }))
      throw new AuthError("A newer read replaced this attempt. Reopen the saved result.", 409);
    return { status: "ready", result };
  } catch (error) {
    await rpc("finish_production_slip", { p_asset: asset, p_lease: lease, p_result: null }).catch(() => undefined);
    if (error instanceof AuthError) throw error;
    throw new AuthError("Could not read this slip. The source is safe; retry or enter details manually.", 503);
  }
}
