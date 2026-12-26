import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { newVoucher } from "@/lib/threadflo/data";
import { workerActor } from "@/lib/server/garment-capture";
import { finalizeIngestion, reserveIngestion } from "@/lib/server/invoice-ingestion";
import { dispatchInvoiceRun } from "@/lib/server/invoice-dispatch";
import { readCaptureRun } from "@/lib/server/capture-runs";
import { captureAsset, captureScope } from "@/lib/server/smart-capture";
import { EVIDENCE_BUCKET } from "@/lib/server/vision-storage";
import { idFor, type BillDraft, type BillItem, type BillSender } from "./bill-inbox";

/**
 * A forwarded bill, put through the same steps as one photographed in the app: private storage, the same reader, and a
 * draft purchase in that person's own list. Access is checked again for every bill, so removing someone stops them here too.
 */
export async function draftFromBill(sender: BillSender, item: BillItem, file: { bytes: Buffer; mime: string; name: string }): Promise<BillDraft> {
  const db = createSupabaseAdminClient(), entity = sender.entity_id, draftId = idFor(item.message_id, "draft"), id = idFor(item.message_id, "reading");
  const actor = await workerActor({ business_id: sender.business_id, job_input: { userId: sender.user_id } }).catch(() => { throw Error("no_access"); });
  await captureScope(actor, entity, "invoice").catch(() => { throw Error("no_access"); });

  const { sessions } = await reserveIngestion(actor, { id, target: { entity, mode: "invoice", targetType: "draft", targetId: draftId }, files: [{ name: file.name, mime: file.mime, size: file.bytes.length }] });
  const [source] = sessions;
  if (!source.uploaded) {
    const asset = await captureAsset(actor, source.id), stored = await db.storage.from(EVIDENCE_BUCKET).upload(asset.original_path, file.bytes, { contentType: file.mime, upsert: false });
    if (stored.error && !/exists/i.test(stored.error.message)) throw Error("storage");
  }
  const run = await finalizeIngestion(actor, id);

  // The draft is saved before reading, so the bill is in the list even if reading never finishes.
  const [entities, locations] = await Promise.all([db.from("company_entities").select("id,gstin,default_godown_id,reporting_timezone").eq("id", entity), db.from("inventory_locations").select("id,company_entity_id").eq("company_entity_id", entity)]);
  if (entities.error || locations.error || !entities.data?.length) throw Error("storage");
  const url = `/api/capture/assets/${source.id}`, doc = newVoucher({ companyEntities: entities.data, locations: locations.data ?? [], activeEntityId: entity, activeUser: { id: sender.user_id } }, "pe");
  Object.assign(doc, { id: draftId, sourceUrl: url, source: file.mime === "application/pdf" ? "pdf" : "photo", history: [{ title: "Forwarded on WhatsApp", detail: file.name }] });
  Object.assign(doc.h, { invoice_ingestion: id, capture_run: id, purchase_capture_flow: true, capture_pages: JSON.stringify([{ id: source.id, pageId: source.id, version: 1, url, name: file.name, mime: file.mime }]) });
  const key = `threadflo:draft:v1:${sender.business_id}:${sender.user_id}:${entity}:pe:${draftId}`;
  const { data: existing } = await db.from("voucher_drafts").select("draft_key").eq("business_id", sender.business_id).eq("user_id", sender.user_id).eq("draft_key", key).maybeSingle();
  if (!existing) {
    const saved = await db.rpc("save_voucher_draft", { p_business_id: sender.business_id, p_user_id: sender.user_id, p_key: key, p_saved_at: Date.now(), p_document: doc });
    if (saved.error) throw Error("storage");
  }
  await dispatchInvoiceRun(run).catch(() => false);
  return { draftId, read: (await readCaptureRun(actor, id)).status === "completed" };
}
