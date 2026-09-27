import type { useOSStore } from "@/lib/os-store";
import type { Product } from "@/lib/os-types";
import { F, type VoucherDocument, type VoucherKey, type VoucherLine, number } from "./voucher-config";
export type Store = ReturnType<typeof useOSStore>;
export function productPhoto(s:Store,pid:string){return s.media.find(m=>m.product_id===pid&&m.media_type==="image"&&["product_photo","catalog","inward_photo"].includes(m.purpose))?.media_url||s.getCurrentProductVersion(pid)?.photo_url||undefined;}
export function productLine(s:Store,p:Product,form:VoucherKey):VoucherLine {
 const item=s.itemMasters.find(i=>i.id===p.item_master_id),v=s.getCurrentProductVersion(p.id),unit=s.inventoryUnits.find(u=>u.product_id===p.id);
 return {id:crypto.randomUUID(),pid:p.id,name:p.title,code:p.business_product_code||p.barcode_value||p.barcode||p.id,photo:productPhoto(s,p.id),itemMasterId:item?.id,category:p.category,qty:1,unit:item?.default_unit||v?.unit||"pcs",rate:form==="si"?(unit?.selling_price||item?.sale_rate||item?.retail_rate||0):(item?.last_purchase_rate||unit?.cost_price||item?.default_rate||0),disc:0,hsn:item?.hsn_sac||"",gst:s.purchaseLines.find(l=>l.product_id===p.id&&l.gst_rate!=null)?.gst_rate??s.saleLines.find(l=>l.product_id===p.id&&l.gst_rate!=null)?.gst_rate??0,note:"",sourceVersionId:v?.id};
}
export function newVoucher(s:Store,form:VoucherKey):VoucherDocument{
 const date=new Date(),localDate=new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,10),entity=s.companyEntities.find(e=>e.id===s.activeEntityId),location=s.locations.find(l=>l.company_entity_id===s.activeEntityId);
 return {id:crypto.randomUUID(),form,h:{series:"MAIN",vchr:"Auto on confirmation",date:localDate,acc_date:localDate,godown:location?.id||"",from:location?.id||"",to:"",inv_ac:"Purchase A/C",sales_ac:"Sales A/C",job_ac:"Job work A/C",buyer_gstin:entity?.gstin||"",party:"",sale_type:"Retail",salesperson:s.activeUser.id,stage:"Embroidery",settlement:"Pending supplier confirmation",reason:"Damaged",outcome:"Refund",rate_status:"Accepted",reverse:false},lines:[],conf:{},history:[]};
}
export function businessState(s:Store){return s.companyEntities.find(e=>e.id===s.activeEntityId)?.gstin?.slice(0,2)||"";}
export function partyState(s:Store,doc:VoucherDocument){const p=s.parties.find(p=>p.id===doc.h.party);return p?.gstin?.slice(0,2)||String(p?.metadata?.state_code||businessState(s));}
export function isInterstate(s:Store,doc:VoucherDocument){return Boolean(businessState(s)&&partyState(s,doc)&&businessState(s)!==partyState(s,doc));}
export function recordDocuments(s:Store):VoucherDocument[]{
 const docs=new Map<string,VoucherDocument>();
 const base=(form:VoucherKey,id:string,no:string,date:string,party:string):VoucherDocument=>({id,recordId:id,form,confirmed:true,h:{vchr:no,series:"MAIN",date,party,godown:"",inv_ac:"Purchase A/C"},lines:[],conf:{},history:[{title:"Created",detail:date}]});
 const line=(pid:string,form:VoucherKey):VoucherLine=>{const p=s.products.find(p=>p.id===pid);return p?productLine(s,p,form):{id:pid,pid,name:pid,code:pid};};
 for(const p of s.purchases.filter(p=>p.company_entity_id===s.activeEntityId)){
  const stored=p.raw_ocr_payload?.voucher_document as VoucherDocument|undefined;
  const d=stored?{...stored,id:p.id,recordId:p.id,confirmed:true}:base("pe",p.id,p.invoice_number||p.id,p.invoice_date||p.created_at.slice(0,10),p.supplier_id);
  if(!stored){d.h.bill_no=p.invoice_number||"";d.h.godown=s.purchaseLines.find(l=>l.purchase_entry_id===p.id)?.location_id||"";d.lines=s.purchaseLines.filter(l=>l.purchase_entry_id===p.id).map(l=>({...line(l.product_id||l.mapped_product_passport_id||"","pe"),id:l.id,name:l.normalized_description||l.raw_description,qty:l.quantity,unit:l.unit,rate:l.rate,hsn:l.hsn_code||"",gst:l.gst_rate||0}));}docs.set(p.id,d);
 }
 for(const sale of s.saleEntries.filter(p=>p.company_entity_id===s.activeEntityId)){
  const customerId=sale.customer_id||s.parties.find(p=>p.name===sale.customer_name)?.id||"";
  const d=base("si",sale.id,sale.invoice_number||sale.id,sale.sale_date,customerId);d.h.mobile=sale.customer_phone||"";d.h.pay_cash=sale.payment_amount||0;d.h.sale_type=sale.sale_channel==="wholesale"?"Wholesale":"Retail";
  d.lines=s.saleLines.filter(l=>l.sale_entry_id===sale.id).map(l=>({...line(l.product_id,"si"),id:l.id,qty:l.quantity,rate:l.selling_price,disc:l.quantity*l.selling_price?l.discount/(l.quantity*l.selling_price)*100:0,hsn:l.hsn_code||"",gst:l.gst_rate||0}));docs.set(sale.id,d);
 }
 for(const issue of s.jobIssueSlips){const d=base("ji",issue.id,issue.slip_number,issue.issue_date,issue.issued_to_party_id);d.h.expected=issue.expected_return_date||"";d.h.remarks=issue.instructions;d.h.stage=issue.work_type||"Embroidery";const sourceLines=issue.lines?.length?issue.lines:issue.product_id?[{id:issue.id,product_id:issue.product_id,quantity:Number(issue.quantity||0),unit:"pcs",rate:0,source_version_id:issue.source_version_id||null}]:[];d.lines=sourceLines.map(l=>({...line(l.product_id,"ji"),id:l.id,qty:l.quantity,unit:l.unit,rate:l.rate,sourceVersionId:l.source_version_id||undefined,issueLineId:s.jobIssueLineItems.find(i=>i.job_issue_id===issue.id&&i.product_passport_id===l.product_id)?.id}));docs.set(issue.id,d);}
 for(const r of s.purchaseReturns){const d=base("pr",r.id,r.id,r.created_at.slice(0,10),r.supplier_id);d.h.orig=r.purchase_entry_id;d.h.reason=r.reason;d.lines=[{...line(r.product_id||"","pr"),qty:r.quantity||1,rate:r.rate||0,gst:r.gst_rate||0}];docs.set(r.id,d);}
 for(const r of s.salesReturns){const d=base("sr",r.id,r.id,r.created_at.slice(0,10),r.customer_id||"");d.h.orig=r.sale_id;d.lines=[{...line(r.product_id,"sr"),qty:r.quantity||1,rate:r.refund_amount/(r.quantity||1),gst:0,cond:r.condition}];docs.set(r.id,d);}
 for(const e of [...s.operationalEvents].reverse()){
  const d=e.after_state?.voucher_document as VoucherDocument|undefined;if(!d||!F[d.form])continue;
  const primary=e.after_state?.primary_record as Record<string,unknown>|undefined;
  const id=String(primary?.purchaseId||primary?.saleId||primary?.slipId||primary?.receiveId||primary?.movementId||primary?.returnId||d.recordId||d.id);
  docs.set(id,{...d,id,recordId:id,confirmed:true});
 }
 return Array.from(docs.values());
}
export function seedOriginal(s:Store,doc:VoucherDocument,original:VoucherDocument):VoucherDocument{
 return {...doc,h:{...doc.h,orig:original.recordId||original.id,party:original.h.party,godown:original.h.godown||doc.h.godown},lines:original.lines.map((l,i)=>{
  if(doc.form==="jr") {const prior=s.jobReceiveLines.filter(r=>r.job_issue_line_item_id===l.issueLineId).reduce((a,r)=>a+r.quantity_received+r.quantity_rejected,0);return {...l,id:crypto.randomUUID(),issued:number(l.qty),prev:prior,received:Math.max(0,number(l.qty)-prior),damaged:0,gst:0};}
  const returned=doc.form==="pr"?s.purchaseReturns.filter(r=>r.purchase_entry_id===original.id&&r.product_id===l.pid).reduce((a,r)=>a+number(r.quantity),0):s.salesReturns.filter(r=>r.sale_id===original.id&&r.product_id===l.pid).reduce((a,r)=>a+number(r.quantity),0);
  const remaining=Math.max(0,number(l.qty)-returned);return {...l,id:crypto.randomUUID(),orig_qty:remaining,qty:i===0?Math.min(1,remaining):0,cond:"Back to stock"};
 })};
}
