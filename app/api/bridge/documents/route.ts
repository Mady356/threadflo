import { bridgeRoute } from "@/lib/bridge/routes";
import { BridgeError, createPrintJob } from "@/lib/bridge/service";
import { requireVisit, salesActor, visitDetails, UUID } from "@/lib/server/sales-workspace";
import { salesReceiptLines } from "@/lib/server/share/sales-receipt";
import type {CollectionDocument} from '@/lib/threadflo/sales-visit';
import { salesDatabase } from "@/lib/server/sales-database";
import { productionAccess, productionJobDetail } from "@/lib/server/production-workspace";
import { shareActor, authorizeShare } from "@/lib/server/share/access";
import { slipModel } from "@/lib/server/share/job-slip";
import { getQrMatrix } from "@/lib/scannable-codes";
import { visitTotals } from "@/lib/threadflo/sales-visit";
import type { BridgeDocument } from "@/lib/bridge/document-layout";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { calculate, type VoucherDocument } from "@/lib/threadflo/voucher-config";
import { invoiceInterstate } from "@/lib/threadflo/purchase-invoice";

const money = (n: unknown) => `₹${Number(n).toFixed(2)}`;
export const POST = bridgeRoute(async (ctx, body, _params, request) => {
  const id = String(body.id || "");
  if (!/^[a-f0-9-]{36}$/i.test(id) || !/^[a-f0-9-]{36}$/i.test(String(body.requestId || ""))) throw new BridgeError("A record and stable print request identifier are required.");
  let document: BridgeDocument;
  let revision: number;
  if(body.source==='sales_receipt'){
    const actor=await salesActor();if(actor.businessId!==ctx.businessId)throw new BridgeError('Business mismatch',403);
    if(!UUID.test(String(body.receiptId||'')))throw new BridgeError('A saved receipt is required.');
    const row=await visitDetails(actor,id),receipt=row.collections.find((c:CollectionDocument)=>c.event_id===body.receiptId) as CollectionDocument|undefined;
    if(!receipt)throw new BridgeError('Receipt not found on this authorised invoice.',404);
    if(!row.sale_id)throw new BridgeError('The linked issued invoice is unavailable.',409);
    await authorizeShare({userId:actor.userId,businessGroupId:actor.businessGroupId,role:actor.role,deviceLocal:false,operational:actor},'sale',row.sale_id,'document');
    revision=1;document={version:1,paper:body.paper==='A5'?'A5':'A4',title:`Payment receipt · ${receipt.reference}`,lines:salesReceiptLines(receipt)};
  } else if (body.source === "sale") {
    const actor = await salesActor();
    if (actor.businessId !== ctx.businessId) throw new BridgeError("Business mismatch",403);
    const row = await requireVisit(actor,id);
    if (row.status !== "confirmed") throw new BridgeError("Only confirmed sales have an invoice.",409);
    const db = salesDatabase();
    const [sale, items, entity] = await Promise.all([
      db.from("sale_entries").select("invoice_number").eq("id",row.sale_id).eq("business_group_id",actor.businessGroupId).single(),
      db.from("sales_visit_lines").select("snapshot,quantity,total").eq("visit_id",id),
      db.from("company_entities").select("name,legal_name,gstin").eq("id",row.company_entity_id).eq("business_group_id",actor.businessGroupId).single(),
    ]);
    if (sale.error || items.error || entity.error) throw new BridgeError("Invoice could not be loaded.",503);
    const v = row.document, h = v.document.h, t = visitTotals(v);
    if (Math.abs(t.net-Number(row.total)) > .01) throw new BridgeError("Invoice totals require review.",409);
    revision = row.revision;
    document = {version:1,paper:body.paper === "A5"?"A5":"A4",title:`Sale invoice · ${sale.data.invoice_number}`,lines:[
      entity.data.legal_name || entity.data.name,`GSTIN: ${entity.data.gstin || "Not recorded"}`,
      `Date: ${h.date}`,`Customer: ${h.customer_name || "Walk-in"}`,`Revision: ${revision}`,"",
      ...(items.data || []).flatMap(l => [String(l.snapshot.name),`${l.snapshot.code || ""} · ${l.quantity} ${l.snapshot.unit || "pcs"} · HSN ${l.snapshot.hsn || "—"} · GST ${l.snapshot.gst || 0}%`, `Net incl. allocated charges/tax: ${money(l.total)}`,""]),
      `Taxable: ${money(t.taxable)}`,`CGST: ${money(t.cgst)} · SGST: ${money(t.sgst)} · IGST: ${money(t.igst)}`,
      `TCS: ${money(t.tcs)} · TDS: ${money(t.tds)} · Rounding: ${money(t.round)}`,
      `Total: ${money(row.total)}`,`Returns: ${money(row.returned)}`,`Paid/applied: ${money(row.paid)}`,`Remaining: ${money(row.total-row.paid-row.returned)}`,
    ]};
  } else if (body.source === "purchase") {
    const actor = await shareActor(request);
    if(!actor.operational || actor.operational.businessId!==ctx.businessId) throw new BridgeError("Purchase access required",403);
    await authorizeShare(actor,"purchase",id,"document");
    const db=createSupabaseAdminClient();
    const {data:receipt,error}=await db.from("purchase_invoice_receipts").select("document,stage").eq("business_id",ctx.businessId).eq("purchase_id",id).maybeSingle();
    if(error || !receipt || receipt.stage!=="posted") throw new BridgeError("Only a posted purchase invoice can be printed through Bridge.",409);
    const d=receipt.document as VoucherDocument, h=d.h, t=calculate(d,invoiceInterstate(d));
    const {data:purchase,error:purchaseError}=await db.from("purchase_entries").select("invoice_number,invoice_date,total").eq("id",id).eq("business_group_id",actor.businessGroupId).single();
    if(purchaseError || Math.abs(Number(purchase.total)-t.net)>.01) throw new BridgeError("Posted purchase totals require review.",409);
    revision=0;
    document={version:1,paper:body.paper==="A5"?"A5":"A4",title:`Purchase invoice copy · ${purchase.invoice_number}`,lines:[
      ctx.businessName,`Supplier: ${h.supplier_name||h.party}`,`Supplier GSTIN: ${h.supplier_gstin||"Not recorded"}`,`Buyer GSTIN: ${h.buyer_gstin||"Not recorded"}`,`Date: ${purchase.invoice_date}`,"",
      ...t.lines.flatMap(l=>[l.name,`${l.code} · ${l.qty} ${l.unit||"pcs"} · Rate ${money(l.rate)} · HSN ${l.hsn||"—"} · GST ${l.gst||0}%`, `Taxable ${money(l.taxable)} · Tax ${money(l.tax)} · Amount ${money(l.amount)}`,""]),
      `Charges/discount: ${money(t.charges)}`,`Taxable: ${money(t.taxable)}`,`CGST ${money(t.cgst)} · SGST ${money(t.sgst)} · IGST ${money(t.igst)}`,`TCS ${money(t.tcs)} · TDS ${money(t.tds)} · Rounding ${money(t.round)}`,`Total: ${money(purchase.total)}`,"Internal copy of the posted purchase record; not a replacement supplier tax invoice.",
    ]};
  } else if (body.source === "production_job") {
    const actor = await shareActor(request);
    if (!actor.operational || actor.operational.businessId !== ctx.businessId) throw new BridgeError("Production access required.",403);
    await authorizeShare(actor,"production_job",id,"document");
    const entity = String(body.entity || "");
    const access = await productionAccess(actor.operational,entity);
    const detail = await productionJobDetail(actor.operational,entity,id,access);
    if (!["active","completed"].includes(detail.job.status)) throw new BridgeError("Issue the job before printing.",409);
    const m = await slipModel(detail as never,actor.businessGroupId,ctx.businessName);
    revision = m.revision;
    document = {version:1,paper:body.paper === "A4"?"A4":"A5",title:`Job issue slip · ${m.reference}`,qr:getQrMatrix(`THREADFLO JOB ${m.reference}`),lines:[
      m.shop,m.branch || "",`Revision: ${m.revision}`,`Worker: ${m.worker}`,`Work: ${m.process}`,`Issued: ${m.issuedAt || "Not recorded"}`,`Due: ${m.due || "Not set"}`,"", "Material / pieces given",
      ...m.sent.map(l => `${l.name} · ${l.code} — ${l.quantity} ${l.unit}`),
      ...(m.expected ? ["", "Expected return",...m.expected.map(l => `${l.name} · ${l.code} — ${l.quantity} ${l.unit}`)] : []),
      "",`Instructions: ${m.instructions}`,`Rate: ${m.rate}`,
      ...(m.referenceCount ? [`${m.referenceCount} reference photographs are available in Threadflo / the PDF slip.`] : []),
      "", "Received by: ____________________", "Date: ____________________",
    ]};
  } else throw new BridgeError("Unsupported document source.");
  const {job,duplicate} = await createPrintJob(ctx,{kind:"document",document,labels:[],title:document.title,printerId:typeof body.printerId==="string"?body.printerId:undefined,entityType:String(body.source),entityId:id,idempotencyKey:`doc:${body.requestId}`});
  return {id:job.id,status:job.status,duplicate};
});
