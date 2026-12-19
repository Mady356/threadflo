// Owner-run, read-only database preparation. Input contains only explicitly approved reference assets.
import { readFile, writeFile } from "node:fs/promises";
import { createSupabaseAdminClient } from "../lib/supabase/admin";
import { currentViews } from "../lib/smart-capture/views";
import { UUID } from "../lib/server/sales-workspace";
import { matchingEmbedding } from "../lib/visual-decomposition/similarity";
import {
  DINO_MODEL,
  DINO_VERSION,
} from "../lib/visual-decomposition/pretrained";

async function main() {
  const [input, output, authorization] = process.argv.slice(2);
  const businessId = process.env.THREADFLO_CAP_MATCH_BUSINESS_ID,
    entityId = process.env.THREADFLO_CAP_MATCH_ENTITY_ID;
  const ref = process.env.THREADFLO_EXPECTED_SUPABASE_REF,
    url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (
    !businessId ||
    !UUID.test(businessId) ||
    !entityId ||
    !UUID.test(entityId) ||
    !ref ||
    !url ||
    new URL(url).origin !== "https://" + ref + ".supabase.co"
  )
    throw Error(
      "Configure the exact pilot business, entity and Supabase project.",
    );
  if (
    !input ||
    !output ||
    authorization !== "--references-authorized-for-typesafe"
  )
    throw Error(
      "Supply input and output paths and explicit reference authorization.",
    );
  const entries: { profileId: string; assetId: string }[] = JSON.parse(
    await readFile(input, "utf8"),
  );
  if (
    !Array.isArray(entries) ||
    !entries.length ||
    entries.length > 60 ||
    entries.some(
      (r) => !r || !UUID.test(r.profileId) || !UUID.test(r.assetId),
    ) ||
    new Set(entries.map((r) => r.assetId)).size !== entries.length
  )
    throw Error("Supply 1–60 distinct approved profile and photo IDs.");
  const db = createSupabaseAdminClient(),
    references = [];
  for (const { profileId, assetId } of entries) {
    const { data: p, error } = await db
      .from("clothing_profiles")
      .select("target_id,document")
      .eq("business_id", businessId)
      .eq("entity_id", entityId)
      .eq("target_type", "product")
      .eq("id", profileId)
      .single();
    if (
      error ||
      !p ||
      !currentViews(p.document).some((a) => a.asset_id === assetId)
    )
      throw Error(
        "Reference is not active on its catalogue product: " + assetId,
      );
    const asset = await db
      .from("capture_assets")
      .select("metadata")
      .eq("business_id", businessId)
      .eq("entity_id", entityId)
      .eq("mode", "product")
      .eq("status", "stored")
      .is("removal_requested_at", null)
      .eq("id", assetId)
      .single();
    const sha256 = asset.data?.metadata?.original?.sha256;
    if (asset.error || !sha256)
      throw Error("Reference upload is unavailable: " + assetId);
    const view = 'output->views->"' + assetId + '"';
    const jobs = await db
      .from("visual_pipeline_runs")
      .select("id,analysis:" + view)
      .eq("business_id", businessId)
      .eq("job_input->>profileId", profileId)
      .eq("lease_protocol", 1)
      .eq("status", "needs_review")
      .not(view, "is", null)
      .order("created_at", { ascending: false })
      .limit(1);
    const job = jobs.data?.[0] as unknown as
      | {
          id: string;
          analysis: import("../lib/visual-decomposition/contracts").Decomposition;
        }
      | undefined;
    if (
      jobs.error ||
      !job?.analysis ||
      job.analysis.featureIdentity?.sourceAssetId !== assetId ||
      job.analysis.featureIdentity?.originalSha256 !== sha256 ||
      !matchingEmbedding(job.analysis, {
        modelId: DINO_MODEL,
        modelVersion: DINO_VERSION,
        level: "whole",
        dimension: 384,
      })
    )
      throw Error(
        "Complete photo analysis for catalogue reference: " + assetId,
      );
    references.push({
      profileId,
      assetId,
      productId: p.target_id,
      garmentJobId: job.id,
      sha256,
    });
  }
  await writeFile(
    output,
    JSON.stringify(
      { businessId, entityId, externalProcessingAuthorized: true, references },
      null,
      2,
    ) + "\n",
    { mode: 0o600, flag: "wx" },
  );
  console.log("Prepared " + references.length + " catalogue references.");
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
