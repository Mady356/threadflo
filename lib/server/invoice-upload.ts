import { randomUUID } from "node:crypto";
import { EVIDENCE_BUCKET, type VisionContext } from "@/lib/server/vision-storage";

const ALLOWED = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);

export function sniffedMime(bytes: Buffer) {
  if (bytes.subarray(0, 5).toString() === "%PDF-") return "application/pdf";
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "image/jpeg";
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
  if (bytes.subarray(0, 4).toString() === "RIFF" && bytes.subarray(8, 12).toString() === "WEBP") return "image/webp";
  return null;
}

export function invoiceObjectPrefix(businessId: string, id: string) {
  return `business/${businessId}/documents/purchase_invoice/${id}`;
}

export function hostedUploadsEnabled() {
  return process.env.VERCEL === "1";
}

export async function storeHostedInvoice(ctx: VisionContext, bytes: Buffer, name: string) {
  const mime = sniffedMime(bytes);
  if (!mime || !ALLOWED.has(mime)) {
    const error = new Error("Choose a JPEG, PNG, WebP image or invoice PDF.");
    (error as Error & { status?: number }).status = 400;
    throw error;
  }
  const id = randomUUID();
  const safe = name.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "upload";
  const objectPath = `${invoiceObjectPrefix(ctx.businessId, id)}/${safe}`;
  const uploaded = await ctx.db.storage.from(EVIDENCE_BUCKET).upload(objectPath, bytes, { contentType: mime, upsert: false });
  if (uploaded.error) {
    const error = new Error("The photo could not be saved. Try again.");
    (error as Error & { status?: number }).status = 503;
    throw error;
  }
  return {
    url: `/api/uploads/file/${ctx.businessId}/${id}`,
    id,
    mime,
    objectPath,
  };
}

export async function readHostedInvoice(ctx: VisionContext, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const prefix = invoiceObjectPrefix(ctx.businessId, id);
  const listed = await ctx.db.storage.from(EVIDENCE_BUCKET).list(prefix);
  const name = listed.data?.find((entry) => entry.name && !entry.name.endsWith("/"))?.name;
  if (!name) return null;
  const downloaded = await ctx.db.storage.from(EVIDENCE_BUCKET).download(`${prefix}/${name}`);
  if (downloaded.error || !downloaded.data) return null;
  const body = Buffer.from(await downloaded.data.arrayBuffer());
  return { body, mime: sniffedMime(body) || downloaded.data.type || "application/octet-stream" };
}
