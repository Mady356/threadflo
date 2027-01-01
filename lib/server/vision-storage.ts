import { createHash, randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { MAX_FILES, MAX_FILE_BYTES, MAX_TOTAL_BYTES } from "@/lib/vision/contracts";
import type { VisionFile } from "./vision-provider";

export const EVIDENCE_BUCKET = "satvaseekr-evidence";
export class VisionError extends Error { constructor(message: string, public status = 400) { super(message); } }
export async function visionContext(request: Request) {
  if (request.method !== "GET") {
    const origin = request.headers.get("origin");
    if (origin && origin !== new URL(request.url).origin) throw new VisionError("Request not allowed", 403);
  }
  const client = await createSupabaseServerClient();
  const { data: { user }, error } = await client.auth.getUser();
  if (error || !user) throw new VisionError("Sign in to store and read documents securely.", 401);
  const db = createSupabaseAdminClient();
  const { data: profile } = await db.from("user_profiles").select("business_id,role").eq("user_id", user.id).single();
  if (!profile?.business_id || !["owner", "admin", "manager", "staff", "purchase", "inventory", "production"].includes(profile.role)) throw new VisionError("You do not have permission to use this workflow.", 403);
  return { db, businessId: profile.business_id as string, userId: user.id };
}
export type VisionContext = Awaited<ReturnType<typeof visionContext>>;
export async function boundedBody(request: Request, limit: number) {
  const reader = request.body?.getReader();
  if (!reader) throw new VisionError("Request body is missing");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) { await reader.cancel(); throw new VisionError("Upload is too large", 413); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  return new Response(Buffer.concat(chunks), { headers: { "Content-Type": request.headers.get("content-type") || "application/json" } });
}
export type StoredFile = { path: string; name: string; mime: string; size: number; hash: string };
export type StoredDocument = { id: string; kind: "purchase_invoice" | "product_photo" | "job_receive"; files: StoredFile[]; page_count: number | null;persistence_status?:string;document_hash?:string };
export function visionError(error: unknown) {
  return NextResponse.json({ error: error instanceof VisionError ? error.message : "We couldn’t complete this request. Please try again or enter manually." }, { status: error instanceof VisionError ? error.status : 503, headers: { "Cache-Control": "no-store" } });
}
export async function documentFor(ctx: VisionContext, id: string, recordedUploader?: string): Promise<StoredDocument> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new VisionError("Document not found", 404);
  const { data, error } = await ctx.db.from("vision_documents").select("*").eq("id", id).eq("business_id", ctx.businessId).eq("uploaded_by", recordedUploader || ctx.userId).single();
  if (error || !data) throw new VisionError("Document not found", 404);
  if(data.persistence_status&&data.persistence_status!=='ready')throw new VisionError('Finishing secure upload. The original is not durable yet.',409);
  return data as StoredDocument;
}
export async function downloadFiles(ctx: VisionContext, doc: StoredDocument, preferProcessed = false): Promise<VisionFile[]> {
  let files = doc.files;
  if (preferProcessed) {
    const { data, error } = await ctx.db.from("vision_document_assets").select("page_index,object_path,mime_type")
      .eq("business_id", ctx.businessId).eq("document_id", doc.id).eq("variant", "processed");
    if (error) throw new Error("Processed document lookup unavailable");
    files = doc.files.map((file, i) => {
      const asset = data?.find(row => row.page_index === i);
      return asset ? { ...file, path: asset.object_path, mime: asset.mime_type, name: `page-${i + 1}.jpg` } : file;
    });
  }
  return Promise.all(files.map(async file => {
    if (!file.path.startsWith(`business/${ctx.businessId}/`)) throw new VisionError("Document not found", 404);
    const { data, error } = await ctx.db.storage.from(EVIDENCE_BUCKET).download(file.path);
    if (error || !data) throw new Error("Document unavailable");
    return { mime: file.mime, name: file.name, bytes: Buffer.from(await data.arrayBuffer()) };
  }));
}
function detectedMime(bytes: Buffer) {
  if (bytes.subarray(0, 5).toString() === "%PDF-") return "application/pdf";
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "image/jpeg";
  if (bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return "image/png";
  if (bytes.subarray(0, 4).toString() === "RIFF" && bytes.subarray(8, 12).toString() === "WEBP") return "image/webp";
  return null;
}
export async function storeDocument(ctx: VisionContext, files: File[], kind: StoredDocument["kind"]) {
  if (!files.length || files.length > MAX_FILES || (kind !== "purchase_invoice" && files.length !== 1)) throw new VisionError(`Choose 1–${kind === "purchase_invoice" ? MAX_FILES : 1} files.`);
  if (files.some(f => !f.size || f.size > MAX_FILE_BYTES) || files.reduce((n, f) => n + f.size, 0) > MAX_TOTAL_BYTES) throw new VisionError("Use files up to 10 MB each and 24 MB in total.");
  const buffers = await Promise.all(files.map(async file => Buffer.from(await file.arrayBuffer())));
  const mimes = buffers.map(detectedMime);
  if (mimes.some((mime, i) => !mime || mime !== files[i].type || (kind !== "purchase_invoice" && mime === "application/pdf"))) throw new VisionError("Choose a JPEG, PNG, WebP image or invoice PDF.");
  if (mimes.includes("application/pdf") && files.length !== 1) throw new VisionError("Upload one PDF, or an ordered set of page images.");
  if (mimes.includes("application/pdf") && buffers[0].includes(Buffer.from("/Encrypt"))) throw new VisionError("This PDF is protected. Upload an unlocked PDF or page photos.");
  const hashes = buffers.map(b => createHash("sha256").update(b).digest("hex"));
  if (new Set(hashes).size !== hashes.length) throw new VisionError("A page appears twice. Remove the duplicate before continuing.");
  const hash = createHash("sha256").update(hashes.join(":" )).digest("hex");
  const existing = await ctx.db.from("vision_documents").select("*").eq("business_id", ctx.businessId).eq("kind", kind).eq("uploaded_by", ctx.userId).eq("document_hash", hash).maybeSingle();
  if (existing.error) throw new Error("Document storage is unavailable");
  if (existing.data) return existing.data as StoredDocument;
  const id = randomUUID();
  const uploaded: StoredFile[] = [];
  try {
    for (let i = 0; i < files.length; i++) {
      const path = `business/${ctx.businessId}/${kind === "product_photo" ? "item_images" : "documents"}/${kind}/${id}/${i + 1}-${hashes[i]}`;
      const { error } = await ctx.db.storage.from(EVIDENCE_BUCKET).upload(path, buffers[i], { contentType: mimes[i]!, upsert: false });
      if (error) throw new Error("Upload failed");
      uploaded.push({ path, name: files[i].name.slice(0, 160), mime: mimes[i]!, size: files[i].size, hash: hashes[i] });
    }
    const { data, error } = await ctx.db.from("vision_documents").insert({ id, business_id: ctx.businessId, kind, document_hash: hash, files: uploaded, page_count: mimes.includes("application/pdf") ? null : files.length, uploaded_by: ctx.userId }).select("*").single();
    if (error) {
      if (error.code === "23505") {
        await ctx.db.storage.from(EVIDENCE_BUCKET).remove(uploaded.map(f => f.path));
        const winner = await ctx.db.from("vision_documents").select("*").eq("business_id", ctx.businessId).eq("kind", kind).eq("uploaded_by", ctx.userId).eq("document_hash", hash).single();
        if (winner.data) return winner.data as StoredDocument;
      }
      throw new Error("Could not retain original document");
    }
    return data as StoredDocument;
  } catch (error) {
    if (uploaded.length) await ctx.db.storage.from(EVIDENCE_BUCKET).remove(uploaded.map(f => f.path));
    throw error;
  }
}
