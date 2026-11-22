import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { getBridgeStore } from "./store";
import { connectionScope } from "./connection-scope";
import type { AgentDevice } from "./service";
import { enqueuePlan, connectorFor } from "./service";
import type { ErpConnectionRow } from "./types";
import { saleVoucher, type ApprovedIdentity } from "./sale-voucher";
import {pumpFinancial} from "./financial-automation";
import { pumpPurchases } from "./purchase-automation";
import { pumpHistoricalTally } from "./migration/payments";
import { pumpOpeningAdvances } from "./migration/advances";

/** Bounded outbox drain on the existing authenticated device poll; no second worker. */
export async function pumpAutomation(device: AgentDevice) {
  const s = getBridgeStore();
  if (s.kind !== "supabase") return;
  const db = createSupabaseAdminClient();
  const connections = await s.select<ErpConnectionRow>("erp_connections", { business_id: device.business_id, device_id: device.id, provider: "tally", disconnected_at: null });
  for (const c of connections) {
    const scope = connectionScope(c);
    const [enabled] = await s.select<{ approved_by: string }>("bridge_automation", { business_id: c.business_id, connection_id: c.id, connection_scope: scope, enabled: true });
    if (!enabled) continue;
    const owner = await db.from("user_profiles").select("role").eq("business_id", c.business_id).eq("user_id", enabled.approved_by).maybeSingle();
    if (owner.error || !["owner", "admin"].includes(owner.data?.role)) continue;
    const connector = await connectorFor(c);
    if (!connector) continue;
    const bucket = Math.floor(Date.now() / 300_000);
    await enqueuePlan(c.business_id,c,connector.getPayments(), { idempotencyKey:`auto-receipts:${c.id}:${bucket}`,requestedBy:enabled.approved_by });
    const rows = await s.select<{ id: string; snapshot: Parameters<typeof saleVoucher>[0]; visit_id: string }>("bridge_sale_outbox", { business_id: c.business_id, connection_id:c.id, connection_scope:scope, status:"pending" }, { order:[{column:"created_at"}],limit:5 });
    const identities = rows.length ? await s.select<ApprovedIdentity>("bridge_current_source_records", {business_id:c.business_id,connection_id:c.id,connection_scope:scope,decision:"linked"}, {limit:10000}) : [];
    for (const row of rows) {
      try {
        const sale = await db.from("sale_entries").select("invoice_number").eq("sales_visit_id",row.visit_id).maybeSingle();
        if (sale.error || !sale.data?.invoice_number) throw Error("Canonical invoice number is unavailable.");
        const voucher = saleVoucher(row.snapshot,sale.data.invoice_number,identities);
        const mappings = await s.select<{kind:string;local_key:string;remote_value:string}>("erp_mappings",{business_id:c.business_id,connection_id:c.id});
        const required = [["sales_ledger","default"],...(voucher.cgst?[["gst_ledger","output_cgst"]]:[]),...(voucher.sgst?[["gst_ledger","output_sgst"]]:[]),...(voucher.igst?[["gst_ledger","output_igst"]]:[]),...(voucher.roundOff?[["gst_ledger","round_off"]]:[])];
        if(required.some(([kind,key])=>!mappings.some(m=>m.kind===kind&&m.local_key===key&&m.remote_value.trim()))) throw Error("Explicit sales/tax/rounding ledger mappings are required before automatic export.");
        const job = await enqueuePlan(c.business_id,c,connector.createSale(voucher), {requestedBy:enabled.approved_by,entityType:"automatic_sale",entityId:row.visit_id,idempotencyKey:`auto-sale:${c.id}:${row.visit_id}`});
        await s.update("bridge_sale_outbox",{business_id:c.business_id,id:row.id,status:"pending"},{status:"queued",sync_job_id:job.id,error:null});
      } catch (e) {
        await s.update("bridge_sale_outbox",{business_id:c.business_id,id:row.id,status:"pending"},{status:"blocked",error:e instanceof Error ? e.message.slice(0,500):"Export requires review"});
      }
    }
    await pumpPurchases({businessId:c.business_id,userId:enabled.approved_by,userName:"Automation",businessName:"Threadflo",role:owner.data?.role,canManage:true,canOperate:true},c,db);
    await pumpFinancial({businessId:c.business_id,userId:enabled.approved_by,userName:"Automation",businessName:"Threadflo",role:owner.data?.role,canManage:true,canOperate:true},c,db);
    await pumpHistoricalTally({businessId:c.business_id,userId:enabled.approved_by,userName:"Automation",businessName:"Threadflo",role:owner.data?.role,canManage:true,canOperate:true},c,db);
    await pumpOpeningAdvances({businessId:c.business_id,userId:enabled.approved_by,userName:"Automation",businessName:"Threadflo",role:owner.data?.role,canManage:true,canOperate:true},c,db);
    const receipts = await s.select<{id:string}>("bridge_receipt_evidence", {business_id:c.business_id,connection_id:c.id,connection_scope:scope,status:"pending"}, {limit:5,order:[{column:"auto_checked_at"},{column:"created_at"}]});
    for (const e of receipts) {
      const {data,error} = await db.rpc("bridge_auto_apply_receipt",{p_business:c.business_id,p_evidence:e.id});
      if (error) throw Error("Automatic receipt application unavailable; evidence is retained.");
      await s.update("bridge_receipt_evidence",{business_id:c.business_id,id:e.id},{auto_checked_at:new Date().toISOString(),auto_review_reason:data?.reason||null});
    }
  }
}

export async function automationAllowed(c: ErpConnectionRow) {
  const [a] = await getBridgeStore().select<{approved_by:string}>("bridge_automation",{business_id:c.business_id,connection_id:c.id,connection_scope:connectionScope(c),enabled:true});
  if(!a || getBridgeStore().kind!=="supabase") return false;
  const {data,error}=await createSupabaseAdminClient().from("user_profiles").select("role").eq("business_id",c.business_id).eq("user_id",a.approved_by).maybeSingle();
  return !error && ["owner","admin"].includes(data?.role);
}
