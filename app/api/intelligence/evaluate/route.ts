import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { reliabilityReport, type EvalExample, type EvalKind, type EvalSourceKind } from "@/lib/intelligence/evaluation";
import { SEMANTIC_MODEL_ID, SEMANTIC_MODEL_VERSION } from "@/lib/intelligence/semantic";
import { openKnowledgeStore } from "@/lib/intelligence/knowledge-runtime";
import { exportVerifiedCorrections } from "@/lib/intelligence/training";
import { createSupabaseAdminClient, hasSupabaseAdminClient } from "@/lib/supabase/admin";
import { experimentalIntelligenceEnabled } from "@/lib/server/intelligence-flags";
import { hostedVisualWrites, visualProfile, requireBusiness } from "@/lib/server/visual-request";

export const runtime = "nodejs";

const KINDS = new Set<EvalKind>(["invoice", "garment"]);
const SOURCES = new Set<EvalSourceKind>(["photographed", "pdf", "synthetic"]);

function missingTable(message: string) {
  return /schema cache|does not exist|Could not find the table/i.test(message);
}

async function roleOf() {
  const profile = await visualProfile();
  return profile?.role || (hostedVisualWrites() ? null : "owner");
}

function experimentalDisabled() {
  if (experimentalIntelligenceEnabled()) return null;
  return NextResponse.json({ error: "Reliability tools are not enabled for this environment." }, { status: 403 });
}

export async function GET(request: Request) {
  const disabled = experimentalDisabled();
  if (disabled) return disabled;
  const access = await requireBusiness(new URL(request.url).searchParams.get("businessId"));
  if (access.error || !access.businessId) return NextResponse.json({ error: "Sign in to review labeled examples." }, { status: access.error || 401 });
  if (!hasSupabaseAdminClient()) return NextResponse.json({ ready: false, reason: "The hosted database is not configured on this server." });
  const db = createSupabaseAdminClient();
  const examples = await db.from("intelligence_eval_examples").select("id,kind,title,source_kind,label,prediction").eq("business_id", access.businessId).order("created_at", { ascending: false });
  if (examples.error) {
    if (missingTable(examples.error.message)) return NextResponse.json({ ready: false, reason: "Migration 020 is not on this database yet." });
    return NextResponse.json({ error: "Labeled examples could not be read." }, { status: 500 });
  }
  const permission = await db.from("intelligence_data_permissions").select("data_use").eq("business_id", access.businessId).maybeSingle();
  const rows: EvalExample[] = (examples.data || []).map((row) => ({
    id: String(row.id),
    kind: row.kind as EvalKind,
    title: String(row.title),
    sourceKind: row.source_kind as EvalSourceKind,
    label: (row.label || {}) as Record<string, unknown>,
    prediction: (row.prediction || null) as Record<string, unknown> | null,
  }));
  const versions = await db.from("intelligence_dataset_versions").select("dataset_version,split,example_count,created_at").eq("business_id", access.businessId).order("created_at", { ascending: false });
  return NextResponse.json({
    ready: true,
    dataUse: permission.data?.data_use === "business_improvement" ? "business_improvement" : "withheld",
    canExport: (await roleOf()) === "owner" || (await roleOf()) === "admin",
    report: reliabilityReport(rows),
    examples: rows,
    datasets: versions.error ? [] : versions.data || [],
    model: { id: SEMANTIC_MODEL_ID, version: SEMANTIC_MODEL_VERSION, runtime: "The garment model runs on the development Mac. Staging does not host it." },
    invoiceReader: { contract: "purchase_invoice_v1", measuredInvoices: rows.filter((row) => row.kind === "invoice" && row.sourceKind !== "synthetic" && row.prediction).length },
  });
}

export async function POST(request: Request) {
  const disabled = experimentalDisabled();
  if (disabled) return disabled;
  const body = await request.json().catch(() => null) as {
    action?: string;
    businessId?: string;
    kind?: string;
    title?: string;
    sourceKind?: string;
    label?: Record<string, unknown>;
    prediction?: Record<string, unknown> | null;
    notes?: string;
    dataUse?: string;
  } | null;
  const access = await requireBusiness(body?.businessId || null);
  if (access.error || !access.businessId) return NextResponse.json({ error: "Sign in to save a labeled example." }, { status: access.error || 401 });
  if (!hasSupabaseAdminClient()) return NextResponse.json({ error: "The hosted database is not configured on this server." }, { status: 503 });
  const db = createSupabaseAdminClient();
  const role = await roleOf();

  if (body?.action === "permission") {
    if (role !== "owner" && role !== "admin") return NextResponse.json({ error: "Only an owner or admin can change data use." }, { status: 403 });
    const dataUse = body.dataUse === "business_improvement" ? "business_improvement" : "withheld";
    const saved = await db.from("intelligence_data_permissions").upsert({
      business_id: access.businessId,
      data_use: dataUse,
      updated_at: new Date().toISOString(),
      updated_by: access.userId,
    });
    if (saved.error) return NextResponse.json({ error: missingTable(saved.error.message) ? "Migration 020 is not on this database yet." : "The permission could not be saved." }, { status: missingTable(saved.error.message) ? 503 : 500 });
    return NextResponse.json({ dataUse });
  }

  if (body?.action === "export") {
    if (role !== "owner" && role !== "admin") return NextResponse.json({ error: "Only an owner or admin can export training data." }, { status: 403 });
    const permission = await db.from("intelligence_data_permissions").select("data_use").eq("business_id", access.businessId).maybeSingle();
    if (permission.error && missingTable(permission.error.message)) return NextResponse.json({ exported: false, reason: "Migration 020 is not on this database yet." });
    const dataUse = permission.data?.data_use === "business_improvement" ? "business_improvement" : "withheld";
    const store = await openKnowledgeStore();
    const claims = await store.claims(access.businessId);
    const versions = await db.from("intelligence_dataset_versions").select("dataset_version").eq("business_id", access.businessId);
    const day = new Date().toISOString().slice(0, 10);
    const sequence = Math.max(0, ...(versions.data || []).map((row) => {
      const version = String(row.dataset_version || "");
      return version.startsWith(`${day}.`) ? Number(version.split(".")[1]) || 0 : 0;
    })) + 1;
    const version = `${day}.${sequence}`;
    const labeled = await db.from("intelligence_eval_examples").select("label").eq("business_id", access.businessId).eq("kind", "garment");
    const reserved = (labeled.data || []).flatMap((row) => {
      const label = row.label && typeof row.label === "object" ? row.label as { designId?: unknown; productId?: unknown } : {};
      const design = typeof label.designId === "string" ? label.designId : typeof label.productId === "string" ? label.productId : "";
      return design ? [design] : [];
    });
    const dataset = exportVerifiedCorrections(claims, dataUse, version, reserved);
    if (!dataset.exported) return NextResponse.json({ exported: false, reason: dataset.reason });
    const root = path.join(process.cwd(), ".data", "datasets", access.businessId, version);
    await mkdir(root, { recursive: true });
    await writeFile(path.join(root, "train.json"), JSON.stringify(dataset.train, null, 2));
    await writeFile(path.join(root, "eval.json"), JSON.stringify(dataset.eval, null, 2));
    await writeFile(path.join(root, "holdout.json"), JSON.stringify(dataset.holdout, null, 2));
    for (const split of ["train", "eval", "holdout"] as const) {
      const rows = dataset[split];
      if (rows.length) {
        const inserted = await db.from("intelligence_training_examples").insert(rows.map((example) => ({
          business_id: access.businessId,
          product_id: example.productId,
          image_id: example.imageId,
          attribute: example.attribute,
          prediction: example.prediction,
          corrected_value: example.correctedValue,
          model_id: example.modelId,
          model_version: example.modelVersion,
          data_use: "business_improvement",
          split: example.split,
          dataset_version: version,
          claim_id: example.claimId,
        })));
        if (inserted.error) return NextResponse.json({ error: "The export files were written, but the database copy failed." }, { status: 500 });
      }
      const recorded = await db.from("intelligence_dataset_versions").insert({
        business_id: access.businessId,
        dataset_version: version,
        split,
        example_count: rows.length,
        created_by: access.userId,
      });
      if (recorded.error) return NextResponse.json({ error: "The export version could not be recorded." }, { status: 500 });
    }
    return NextResponse.json({
      exported: true,
      version,
      reason: dataset.reason,
      counts: { train: dataset.train.length, eval: dataset.eval.length, holdout: dataset.holdout.length },
    });
  }

  const kind = body?.kind;
  const sourceKind = body?.sourceKind;
  const title = body?.title?.trim() || "";
  if (!kind || !KINDS.has(kind as EvalKind) || !sourceKind || !SOURCES.has(sourceKind as EvalSourceKind) || !title) {
    return NextResponse.json({ error: "A title, kind, and source are required." }, { status: 400 });
  }
  if (kind === "garment" && sourceKind === "pdf") return NextResponse.json({ error: "A garment example is a photograph or a synthetic image." }, { status: 400 });
  const inserted = await db.from("intelligence_eval_examples").insert({
    business_id: access.businessId,
    kind,
    title,
    source_kind: sourceKind,
    label: body?.label && typeof body.label === "object" ? body.label : {},
    prediction: body?.prediction && typeof body.prediction === "object" ? body.prediction : null,
    notes: body?.notes || null,
    created_by: access.userId,
  }).select("id,kind,title,source_kind,label,prediction").single();
  if (inserted.error || !inserted.data) {
    return NextResponse.json({ error: inserted.error && missingTable(inserted.error.message) ? "Migration 020 is not on this database yet." : "The example could not be saved." }, { status: inserted.error && missingTable(inserted.error.message) ? 503 : 500 });
  }
  const example: EvalExample = {
    id: String(inserted.data.id),
    kind: inserted.data.kind as EvalKind,
    title: String(inserted.data.title),
    sourceKind: inserted.data.source_kind as EvalSourceKind,
    label: (inserted.data.label || {}) as Record<string, unknown>,
    prediction: (inserted.data.prediction || null) as Record<string, unknown> | null,
  };
  return NextResponse.json({ example, report: reliabilityReport([example]) });
}
