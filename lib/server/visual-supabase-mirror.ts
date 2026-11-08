import { readFile } from "node:fs/promises";
import path from "node:path";
import { createSupabaseAdminClient, hasSupabaseAdminClient } from "@/lib/supabase/admin";
import type { Decomposition } from "@/lib/visual-decomposition/contracts";
import type { StoredCorrection, StoredImage, StoredJob } from "@/lib/server/visual-store";
import { correctionRecord, evidenceObjectPath, hostedAnalysisStatus, isUuid, pathBelongsToBusiness, regionInsertOrder } from "@/lib/server/visual-hosted";

const BUCKET = "satvaseekr-evidence";
type HostedSchema = "visual" | "vision" | "none";
let schemaCache: { schema: HostedSchema; at: number } | null = null;

export async function hostedSchema(): Promise<HostedSchema> {
  if (!hasSupabaseAdminClient()) return "none";
  if (schemaCache && (schemaCache.schema === "visual" || Date.now() - schemaCache.at < 60_000)) return schemaCache.schema;
  const db = createSupabaseAdminClient();
  const visual = await db.from("visual_product_images").select("id").limit(1);
  const schema: HostedSchema = !visual.error ? "visual" : !(await db.from("vision_documents").select("id").limit(1)).error ? "vision" : "none";
  schemaCache = { schema, at: Date.now() };
  return schema;
}

export function resetHostedSchemaForTests() {
  schemaCache = null;
}

function root() {
  return process.env.THREADFLO_VISUAL_DATA || path.join(process.cwd(), ".data", "threadflo-visual");
}

async function imageBytes(record: StoredImage) {
  return readFile(path.join(root(), record.businessId, "blobs", record.sha256));
}

export async function hostedResult(businessId: string, jobId: string) {
  const schema = await hostedSchema();
  if (schema === "none" || !isUuid(businessId) || !isUuid(jobId)) return null;
  const db = createSupabaseAdminClient();
  if (schema === "visual") {
    const run = await db.from("visual_pipeline_runs").select("parameters").eq("id", jobId).eq("business_id", businessId).maybeSingle();
    return run.data?.parameters?.result || null;
  }
  const analysis = await db.from("item_image_analyses").select("suggested_attributes_json").eq("id", jobId).eq("business_id", businessId).maybeSingle();
  return analysis.data?.suggested_attributes_json?.result || null;
}

export async function downloadHostedBytes(businessId: string, objectPath: string) {
  if (!hasSupabaseAdminClient() || !pathBelongsToBusiness(objectPath, businessId)) return null;
  const downloaded = await createSupabaseAdminClient().storage.from(BUCKET).download(objectPath);
  if (downloaded.error || !downloaded.data) return null;
  return Buffer.from(await downloaded.data.arrayBuffer());
}

async function uploadBytes(objectPath: string, bytes: Buffer, contentType: string) {
  const uploaded = await createSupabaseAdminClient().storage.from(BUCKET).upload(objectPath, bytes, { contentType, upsert: false });
  if (!uploaded.error) return true;
  return String(uploaded.error.message || "").toLowerCase().includes("exist");
}

export async function loadHostedImage(businessId: string, imageId: string): Promise<{ image: StoredImage; body: Buffer } | null> {
  const schema = await hostedSchema();
  if (schema === "none" || !isUuid(businessId) || !isUuid(imageId)) return null;
  const db = createSupabaseAdminClient();
  if (schema === "visual") {
    const row = await db.from("visual_product_images").select("id,product_id,original_object_path,original_sha256,mime_type,width,height,exif,created_at").eq("id", imageId).eq("business_id", businessId).maybeSingle();
    const stored = row.data;
    const objectPath = stored?.original_object_path;
    if (!stored || !objectPath) return null;
    const body = await downloadHostedBytes(businessId, objectPath);
    if (!body) return null;
    const exif = stored.exif && typeof stored.exif === "object" ? stored.exif as { name?: string; draftLineId?: string; productId?: string } : {};
    return {
      body,
      image: {
        id: stored.id,
        businessId,
        sha256: String(stored.original_sha256 || ""),
        mime: String(stored.mime_type || "image/jpeg"),
        name: String(exif.name || "garment.jpg"),
        width: stored.width ?? null,
        height: stored.height ?? null,
        bytes: body.length,
        productId: (typeof exif.productId === "string" ? exif.productId : stored.product_id) || null,
        draftLineId: exif.draftLineId || null,
        createdAt: String(stored.created_at || new Date().toISOString()),
        uploadStatus: "stored",
        hosted: true,
        objectPath,
      },
    };
  }
  const document = await db.from("vision_documents").select("id,document_hash,files,created_at").eq("id", imageId).eq("business_id", businessId).eq("kind", "product_photo").maybeSingle();
  const storedDocument = document.data;
  const file = Array.isArray(storedDocument?.files) ? storedDocument.files[0] : null;
  if (!storedDocument || !file?.path) return null;
  const body = await downloadHostedBytes(businessId, file.path);
  if (!body) return null;
  return {
    body,
    image: {
      id: storedDocument.id,
      businessId,
      sha256: String(storedDocument.document_hash || ""),
      mime: String(file.mime || "image/jpeg"),
      name: String(file.name || "garment.jpg"),
      width: null,
      height: null,
      bytes: body.length,
      productId: typeof file.productId === "string" ? file.productId : null,
      draftLineId: typeof file.draftLineId === "string" ? file.draftLineId : null,
      createdAt: String(storedDocument.created_at || new Date().toISOString()),
      uploadStatus: "stored",
      hosted: true,
      objectPath: file.path,
    },
  };
}

export async function mirrorVisualImage(record: StoredImage, userId?: string | null, provided?: Buffer | null) {
  const schema = await hostedSchema();
  if (schema === "none" || !isUuid(record.businessId) || !record.width || !record.height) return false;
  const db = createSupabaseAdminClient();
  const bytes = provided || await imageBytes(record).catch(() => null);
  if (!bytes) return false;
  const objectPath = evidenceObjectPath(record.businessId, record.id, record.sha256);
  if (schema === "vision" && !isUuid(userId)) return false;
  if (schema === "vision") {
    const existing = await db.from("vision_documents").select("id,files").eq("business_id", record.businessId).eq("kind", "product_photo").eq("uploaded_by", userId).eq("document_hash", record.sha256).maybeSingle();
    if (existing.data?.id) {
      const file = Array.isArray(existing.data.files) ? existing.data.files[0] : null;
      if (file?.path) record.objectPath = file.path;
      if (file?.path) record.id = existing.data.id;
      return Boolean(file?.path);
    }
  }
  if (!await uploadBytes(objectPath, bytes, record.mime)) return false;
  record.objectPath = objectPath;
  if (schema === "visual") {
    const inserted = await db.from("visual_product_images").upsert({
      id: record.id,
      business_id: record.businessId,
      product_id: isUuid(record.productId) ? record.productId : null,
      original_object_path: objectPath,
      original_sha256: record.sha256,
      mime_type: record.mime,
      width: record.width,
      height: record.height,
      exif: { productId: record.productId, draftLineId: record.draftLineId, name: record.name },
      created_by: isUuid(userId) ? userId : null,
    }, { onConflict: "id" });
    return !inserted.error;
  }
  const inserted = await db.from("vision_documents").upsert({
    id: record.id,
    business_id: record.businessId,
    kind: "product_photo",
    document_hash: record.sha256,
    files: [{ path: objectPath, name: record.name, mime: record.mime, size: record.bytes, hash: record.sha256, productId: record.productId, draftLineId: record.draftLineId }],
    page_count: 1,
    uploaded_by: userId,
  }, { onConflict: "id" });
  return !inserted.error;
}

function analysisPayload(job: StoredJob, result: Decomposition | null | undefined, corrections: unknown[]) {
  return { verified: false, inputs: job.inputs, attempt: job.attempt, pipelineVersion: job.pipelineVersion, sha256: job.sha256, productId: job.productId, draftLineId: job.draftLineId, result: result || null, humanCorrections: corrections };
}

export async function mirrorVisualRun(job: StoredJob, result?: Decomposition | null) {
  // New jobs can only publish through the lease-fenced RPC, never this legacy mirror.
  if (job.pipelineVersion === 'garment-worker-v1') return false;
  const schema = await hostedSchema();
  if (schema === "none" || !isUuid(job.businessId) || !isUuid(job.imageId)) return false;
  const db = createSupabaseAdminClient();
  if (schema === "visual") {
    const inserted = await db.from("visual_pipeline_runs").upsert({
      id: job.id,
      business_id: job.businessId,
      image_id: job.imageId,
      pipeline_version: job.pipelineVersion,
      status: job.status,
      parameters: { attempt: job.attempt, sha256: job.sha256, productId: job.productId, draftLineId: job.draftLineId, inputs: job.inputs, result: result || null },
      stages: job.stages,
      error: job.error,
      started_at: job.startedAt,
      completed_at: job.completedAt,
    }, { onConflict: "id" });
    if (inserted.error) return false;
    if (result) await persistDecompositionRows(job, result, null);
    return true;
  }
  const itemId = job.productId || (job.draftLineId ? `draft:${job.draftLineId}` : job.imageId);
  const current = await db.from("item_image_analyses").select("suggested_attributes_json").eq("id", job.id).maybeSingle();
  const previous = Array.isArray(current.data?.suggested_attributes_json?.humanCorrections) ? current.data.suggested_attributes_json.humanCorrections : [];
  const inserted = await db.from("item_image_analyses").upsert({
    id: job.id,
    business_id: job.businessId,
    image_id: job.imageId,
    item_id: itemId,
    provider: "threadflo",
    model: job.pipelineVersion,
    schema_version: "visual-decomposition-v1",
    prompt_version: job.pipelineVersion,
    taxonomy_hash: job.sha256,
    status: hostedAnalysisStatus(job.status),
    suggested_attributes_json: analysisPayload(job, result, previous),
  }, { onConflict: "id" });
  return !inserted.error;
}

async function persistDecompositionRows(job: StoredJob, result: Decomposition, objectPath: string | null) {
  const db = createSupabaseAdminClient();
  const regions = regionInsertOrder(result.regions || []);
  if (regions.length) {
    await db.from("visual_regions").upsert(regions.map(region => ({
      id: region.id,
      business_id: job.businessId,
      pipeline_run_id: job.id,
      image_id: job.imageId,
      parent_region_id: region.parentId && isUuid(region.parentId) ? region.parentId : null,
      kind: region.kind,
      component_class: region.label,
      semantic_status: region.semanticStatus,
      bbox_original: region.bboxOriginal,
      bbox_normalized: region.bboxNormalized,
      polygon_original: region.polygonOriginal,
      mask_object_path: region.mask ? objectPath : null,
      visibility: region.visibility,
      confidence: region.confidence,
    })), { onConflict: "id" });
  }
  const embeddings = (result.embeddings || []).filter(item => isUuid(item.id) && item.vector?.length === item.dimension);
  if (embeddings.length) {
    await db.from("visual_embeddings").upsert(embeddings.map(item => ({
      id: item.id,
      business_id: job.businessId,
      pipeline_run_id: job.id,
      subject_type: item.subjectType,
      subject_id: item.subjectId,
      hierarchy_level: item.level,
      collection_key: `${item.modelId}@${item.modelVersion}`,
      model_key: item.modelId,
      model_version: item.modelVersion,
      dimension: item.dimension,
      preprocessing: item.preprocessing,
      source_box: item.sourceBox,
      normalization: item.normalization,
      embedding: `[${item.vector.join(",")}]`,
    })), { onConflict: "id" });
  }
}

export async function hostedImageOwned(businessId: string, imageId: string) {
  if (!hasSupabaseAdminClient() || !isUuid(businessId) || !isUuid(imageId)) return false;
  const schema = await hostedSchema();
  if (schema === "none") return false;
  const db = createSupabaseAdminClient();
  const table = schema === "visual" ? "visual_product_images" : "vision_documents";
  const row = await db.from(table).select("id").eq("business_id", businessId).eq("id", imageId).maybeSingle();
  return Boolean(row.data?.id);
}

export async function mirrorCorrection(record: StoredCorrection, userId?: string | null) {
  const schema = await hostedSchema();
  if (schema === "none" || !isUuid(record.businessId)) return false;
  const db = createSupabaseAdminClient();
  const reviewer = isUuid(userId) ? userId : isUuid(record.reviewer) ? record.reviewer : null;
  if (schema === "visual") {
    const subjectId = isUuid(record.regionId) ? record.regionId : isUuid(record.imageId) ? record.imageId : null;
    if (!reviewer || !subjectId) return false;
    const inserted = await db.from("visual_human_corrections").insert({
      id: record.id,
      business_id: record.businessId,
      subject_type: record.field === "mask" ? "region" : "image",
      subject_id: subjectId,
      correction_type: record.field,
      previous_value: { value: record.originalValue, modelId: record.modelId, modelVersion: record.modelVersion },
      corrected_value: { value: record.correctedValue, verified: false, productId: record.productId },
      corrected_by: reviewer,
    });
    return !inserted.error;
  }
  if (!isUuid(record.imageId)) return false;
  const current = await db.from("item_image_analyses").select("id,suggested_attributes_json,status").eq("business_id", record.businessId).eq("image_id", record.imageId).order("created_at", { ascending: false }).limit(1).maybeSingle();
  const payload = current.data?.suggested_attributes_json && typeof current.data.suggested_attributes_json === "object" ? current.data.suggested_attributes_json : { verified: false, humanCorrections: [] };
  const corrections = Array.isArray(payload.humanCorrections) ? payload.humanCorrections : [];
  corrections.push(correctionRecord(record));
  payload.humanCorrections = corrections;
  payload.verified = false;
  if (!current.data?.id) return false;
  const updated = await db.from("item_image_analyses").update({
    suggested_attributes_json: payload,
    status: current.data.status === "failed" ? "failed" : "needs_review",
  }).eq("id", current.data.id).eq("business_id", record.businessId);
  return !updated.error;
}

export async function hostedCatalog(businessId: string) {
  const schema = await hostedSchema();
  if (schema === "none" || !isUuid(businessId)) return null;
  const db = createSupabaseAdminClient();
  if (schema === "visual") {
    const images = await db.from("visual_product_images").select("id,product_id,original_sha256,original_object_path,exif,created_at").eq("business_id", businessId);
    if (images.error || !images.data) return null;
    const runs = await db.from("visual_pipeline_runs").select("id,image_id,status,parameters,created_at").eq("business_id", businessId);
    const corrections = await db.from("visual_human_corrections").select("correction_type,previous_value,corrected_value,created_at,subject_id").eq("business_id", businessId);
    return images.data.map(image => {
      const productId = typeof image.exif?.productId === "string" ? image.exif.productId : image.product_id;
      if (!productId) return null;
      const job = (runs.data || []).filter(run => run.image_id === image.id).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
      return {
        productId,
        imageId: image.id as string,
        url: `/api/visual-decomposition/photos/${businessId}/${image.id}`,
        sha256: image.original_sha256 as string,
        objectPath: image.original_object_path as string,
        jobId: job?.id || null,
        jobStatus: job?.status || null,
        inputs: job?.parameters?.inputs || null,
        corrections: (corrections.data || []).filter(row => row.corrected_value?.verified === false && (row.corrected_value?.productId === productId || row.subject_id === image.id)).map(row => ({ field: row.correction_type as string, originalValue: String(row.previous_value?.value || ""), correctedValue: String(row.corrected_value?.value || ""), verified: false as const, createdAt: row.created_at as string })),
      };
    }).filter((row): row is NonNullable<typeof row> => Boolean(row));
  }
  const documents = await db.from("vision_documents").select("id,document_hash,files,created_at").eq("business_id", businessId).eq("kind", "product_photo");
  if (documents.error || !documents.data) return null;
  const analyses = await db.from("item_image_analyses").select("id,image_id,status,suggested_attributes_json,created_at").eq("business_id", businessId);
  return documents.data.map(document => {
    const file = Array.isArray(document.files) ? document.files[0] : null;
    const productId = typeof file?.productId === "string" ? file.productId : null;
    if (!productId || !file?.path) return null;
    const job = (analyses.data || []).filter(row => row.image_id === document.id).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
    const suggestions = job?.suggested_attributes_json;
    return {
      productId,
      imageId: document.id as string,
      url: `/api/visual-decomposition/photos/${businessId}/${document.id}`,
      sha256: document.document_hash as string,
      objectPath: file.path as string,
      jobId: job?.id || null,
      jobStatus: job?.status === "needs_review" ? "needs_review" as const : job?.status === "processing" ? "processing" as const : job?.status === "failed" ? "failed" as const : null,
      inputs: suggestions?.inputs || null,
      corrections: Array.isArray(suggestions?.humanCorrections) ? suggestions.humanCorrections.filter((row: { verified?: boolean }) => row?.verified === false) : [],
    };
  }).filter((row): row is NonNullable<typeof row> => Boolean(row));
}

export async function hostedProcessingJobs(businessId?: string) {
  const schema = await hostedSchema();
  if (schema !== "vision" && schema !== "visual") return [];
  const db = createSupabaseAdminClient();
  if (schema === "visual") {
    let query = db.from("visual_pipeline_runs").select("id,business_id,image_id,status,parameters").in("status", ["queued", "processing"]).limit(20);
    if (businessId) query = query.eq("business_id", businessId);
    const runs = await query;
    const rows = [];
    for (const run of runs.data || []) {
      const image = await db.from("visual_product_images").select("original_object_path,mime_type,exif,original_sha256").eq("id", run.image_id).eq("business_id", run.business_id).maybeSingle();
      if (!image.data?.original_object_path) continue;
      rows.push({ jobId: run.id as string, businessId: run.business_id as string, imageId: run.image_id as string, attempt: Number(run.parameters?.attempt || 0), objectPath: image.data.original_object_path as string, sha256: String(image.data.original_sha256 || run.parameters?.sha256 || ""), mime: String(image.data.mime_type || "image/jpeg"), name: String(image.data.exif?.name || "garment.jpg"), productId: run.parameters?.productId || image.data.exif?.productId || null });
    }
    return rows;
  }
  let analysesQuery = db.from("item_image_analyses").select("id,business_id,image_id,suggested_attributes_json").eq("status", "processing").limit(20);
  if (businessId) analysesQuery = analysesQuery.eq("business_id", businessId);
  const analyses = await analysesQuery;
  const rows = [];
  for (const row of analyses.data || []) {
    const document = await db.from("vision_documents").select("files,document_hash").eq("id", row.image_id).eq("business_id", row.business_id).maybeSingle();
    const file = Array.isArray(document.data?.files) ? document.data.files[0] : null;
    if (!file?.path) continue;
    rows.push({ jobId: row.id as string, businessId: row.business_id as string, imageId: row.image_id as string, attempt: Number(row.suggested_attributes_json?.attempt || 0), objectPath: file.path as string, sha256: String(document.data?.document_hash || ""), mime: String(file.mime || "image/jpeg"), name: String(file.name || "garment.jpg"), productId: file.productId || null });
  }
  return rows;
}
