import { businessDateOf } from "@/lib/threadflo/business-calendar";
import {businessToday} from '@/lib/threadflo/business-calendar';
import {firstBy,groupBy} from '@/lib/index-rows';
import {invoiceInterstate} from './purchase-invoice';
import type { useOSStore } from "@/lib/os-store";
import type { Product } from "@/lib/os-types";
import { F, type VoucherDocument, type VoucherKey, type VoucherLine, number } from "./voucher-config";
export type Store = ReturnType<typeof useOSStore>;
// Array identity changes on store updates. Weak keys release old account/snapshot data.
const photoIndexes = new WeakMap<Store['media'], Map<string,string>>();
export function productPhoto(s:Store,pid:string){
 let photos=photoIndexes.get(s.media);
 if(!photos){photos=new Map();for(const m of s.media)if(m.product_id&&m.media_type==='image'&&['product_photo','catalog','inward_photo'].includes(m.purpose)&&!photos.has(m.product_id))photos.set(m.product_id,m.media_url);photoIndexes.set(s.media,photos);}
 return photos.get(pid)||s.getCurrentProductVersion(pid)?.photo_url||undefined;
}
export function productLine(s:Store,p:Product,form:VoucherKey):VoucherLine {
 const item=s.itemMasters.find(i=>i.id===p.item_master_id),v=s.getCurrentProductVersion(p.id),unit=s.inventoryUnits.find(u=>u.product_id===p.id);
 return {id:crypto.randomUUID(),pid:p.id,name:p.title,code:p.business_product_code||p.barcode_value||p.barcode||p.id,photo:productPhoto(s,p.id),itemMasterId:item?.id,category:p.category,qty:1,unit:item?.default_unit||v?.unit||"pcs",rate:form==="si"?(unit?.selling_price||item?.sale_rate||item?.retail_rate||0):(item?.last_purchase_rate||unit?.cost_price||item?.default_rate||0),disc:0,hsn:item?.hsn_sac||"",gst:form==="si"?undefined:0,note:"",sourceVersionId:v?.id};
}
/** Branch, locations and the operator are all a new voucher needs. */
export type VoucherDefaults={companyEntities:(Pick<Store['companyEntities'][number],'id'|'gstin'>&{default_godown_id?:string|null;reporting_timezone?:string|null})[];locations:Pick<Store['locations'][number],'id'|'company_entity_id'>[];activeEntityId:string;activeUser:{id:string}};
export function newVoucher(s:VoucherDefaults,form:VoucherKey):VoucherDocument{
 const entity=s.companyEntities.find(e=>e.id===s.activeEntityId),localDate=businessToday(entity?.reporting_timezone),location=s.locations.find(l=>l.company_entity_id===s.activeEntityId&&l.id===entity?.default_godown_id)||s.locations.find(l=>l.company_entity_id===s.activeEntityId);
 return {id:crypto.randomUUID(),form,h:{...(form==='pe'?{item_identity_version:3}:{}),series:"MAIN",vchr:"Auto on confirmation",date:localDate,acc_date:localDate,company_entity_id:s.activeEntityId,godown:location?.id||"",from:location?.id||"",to:"",inv_ac:"Purchase A/C",sales_ac:"Sales A/C",job_ac:"Job work A/C",buyer_gstin:entity?.gstin||"",party:"",sale_type:"Retail",salesperson:s.activeUser.id,stage:"Embroidery",settlement:"Pending supplier confirmation",reason:"Damaged",outcome:"Refund",rate_status:"Accepted",reverse:false},lines:[],conf:{},history:[]};
}
export function businessState(s:Store){return s.companyEntities.find(e=>e.id===s.activeEntityId)?.gstin?.slice(0,2)||"";}
export function partyState(s:Store,doc:VoucherDocument){const p=s.parties.find(p=>p.id===doc.h.party);return p?.gstin?.slice(0,2)||String(p?.metadata?.state_code||businessState(s));}
export function isInterstate(s:Store,doc:VoucherDocument){if(doc.form==='pe')return invoiceInterstate(doc);if(doc.h.tax_treatment==="igst")return true;if(doc.h.tax_treatment==='cgst_sgst')return false;return Boolean(businessState(s)&&partyState(s,doc)&&businessState(s)!==partyState(s,doc));}
export function recordDocuments(s:Store):VoucherDocument[]{
 const docs=new Map<string,VoucherDocument>();
 const products=firstBy(s.products,p=>p.id),purchaseLines=groupBy(s.purchaseLines,l=>l.purchase_entry_id),saleLines=groupBy(s.saleLines,l=>l.sale_entry_id);
 const jobs=firstBy(s.jobs,j=>j.id),issues=firstBy(s.jobIssueSlips,i=>i.job_id),sales=firstBy(s.saleEntries,r=>r.id),parties=firstBy(s.parties,p=>p.name);
 const movements=firstBy(s.movements,m=>JSON.stringify([m.movement_type,m.related_document_id]));
 const productTemplates=new Map<string,VoucherLine>();
 const base=(form:VoucherKey,id:string,no:string,date:string,party:string):VoucherDocument=>({id,recordId:id,form,confirmed:true,h:{vchr:no,series:"MAIN",date,party,godown:"",inv_ac:"Purchase A/C"},lines:[],conf:{},history:[{title:"Created",detail:date}]});
 const line=(pid:string,form:VoucherKey):VoucherLine=>{const p=products.get(pid);if(!p)return {id:pid,pid,name:pid,code:pid};const key=JSON.stringify([pid,form]);let template=productTemplates.get(key);if(!template){template=productLine(s,p,form);productTemplates.set(key,template);}return {...template,id:crypto.randomUUID()};};
 for(const p of s.purchases.filter(p=>p.company_entity_id===s.activeEntityId)){
  const stored=p.raw_ocr_payload?.voucher_document as VoucherDocument|undefined;
  const d=stored?{...stored,id:p.id,recordId:p.id,confirmed:true,h:{...stored.h,vchr:p.invoice_number||p.id}}:base("pe",p.id,p.invoice_number||p.id,p.invoice_date||businessDateOf(p.created_at),p.supplier_id);
  if(stored?.h.purchase_stage==="received")d.confirmed=false;
  const purchaseLocation=purchaseLines.get(p.id)?.[0]?.location_id||"";
  if(!stored){d.h.bill_no=p.invoice_number||"";d.lines=(purchaseLines.get(p.id)||[]).map(l=>({...line(l.product_id||l.mapped_product_passport_id||"","pe"),id:l.id,name:l.normalized_description||l.raw_description,qty:l.quantity,unit:l.unit,rate:l.rate,hsn:l.hsn_code||"",gst:l.gst_rate||0}));}d.h.godown=d.h.godown||purchaseLocation;docs.set(p.id,d);
 }
 for(const sale of s.saleEntries.filter(p=>p.company_entity_id===s.activeEntityId)){
  // Sales v3 has its own immutable inclusive-price snapshot and return limits.
  // Never reconstruct it through the legacy voucher/return price engine.
  if(sale.sales_visit_id)continue;
  const customerId=sale.customer_id||parties.get(sale.customer_name||"")?.id||"";
  const saleMovement=movements.get(JSON.stringify(["sale",sale.id]));
  const d=base("si",sale.id,sale.invoice_number||sale.id,sale.sale_date,customerId);d.h.mobile=sale.customer_phone||"";d.h.pay_cash=sale.payment_amount||0;d.h.sale_type=sale.sale_channel==="wholesale"?"Wholesale":"Retail";d.h.godown=saleMovement?.from_location_id||"";
  d.lines=(saleLines.get(sale.id)||[]).map(l=>({...line(l.product_id,"si"),id:l.id,qty:l.quantity,rate:l.selling_price,disc:l.quantity*l.selling_price?l.discount/(l.quantity*l.selling_price)*100:0,hsn:l.hsn_code||"",gst:l.gst_rate||0}));docs.set(sale.id,d);
 }
 for(const issue of s.jobIssueSlips){const job=jobs.get(issue.job_id),movement=movements.get(JSON.stringify(["job_issue",issue.job_id]));const d=base("ji",issue.id,issue.slip_number,issue.issue_date,issue.issued_to_party_id);d.h.expected=issue.expected_return_date||"";d.h.remarks=issue.instructions;d.h.stage=issue.work_type||job?.stage||"Embroidery";d.h.godown=movement?.from_location_id||"";const sourceLines=issue.lines?.length?issue.lines:issue.product_id?[{id:issue.id,product_id:issue.product_id,quantity:Number(issue.quantity||0),unit:"pcs",rate:job?.agreed_rate||job?.quoted_rate||undefined,source_version_id:issue.source_version_id||null}]:[];d.lines=sourceLines.map(l=>{const product=line(l.product_id,"ji");return {...product,id:l.id,qty:l.quantity,unit:l.unit,rate:number(l.rate)||number(product.rate),sourceVersionId:l.source_version_id||undefined,issueLineId:s.jobIssueLineItems.find(i=>[issue.id,issue.job_id].includes(i.job_issue_id)&&i.product_passport_id===l.product_id)?.id};});docs.set(issue.id,d);}
 for(const receipt of s.jobReceiveRecords){const job=jobs.get(receipt.job_id||""),issue=issues.get(receipt.job_id||""),movement=movements.get(JSON.stringify(["job_receive",receipt.id])),pid=receipt.output_product_id||job?.product_id||issue?.product_id||"";const d=base("jr",receipt.id,receipt.id,receipt.received_date,issue?.issued_to_party_id||job?.assigned_party_id||"");d.h.orig=issue?.id||"";d.h.godown=receipt.received_location_id||movement?.to_location_id||"";d.h.rate_status=receipt.rate_difference?"Needs revision":"Accepted";d.lines=[{...line(pid,"jr"),id:receipt.id,issued:receipt.quantity_received+receipt.quantity_rejected,prev:0,received:receipt.quantity_received,damaged:receipt.quantity_rejected,rate:receipt.owner_agreed_rate||receipt.karigar_quoted_rate||0,gst:0}];docs.set(receipt.id,d);}
 for(const movement of s.movements.filter(m=>m.movement_type==="transfer"&&m.from_location_id&&m.to_location_id)){const d=base("gt",movement.id,movement.id,businessDateOf(movement.created_at),"");d.h.from=movement.from_location_id||"";d.h.to=movement.to_location_id||"";d.h.remarks=movement.reason||"";d.lines=[{...line(movement.product_id,"gt"),id:movement.id,qty:movement.quantity,unit:movement.unit||"pcs"}];docs.set(movement.id,d);}
 for(const r of s.purchaseReturns){const movement=movements.get(JSON.stringify(["return",r.id]));const d=base("pr",r.id,r.id,businessDateOf(r.created_at),r.supplier_id);d.h.orig=r.purchase_entry_id;d.h.reason=r.reason;d.h.godown=movement?.from_location_id||"";d.lines=[{...line(r.product_id||"","pr"),qty:r.quantity||1,rate:r.rate||0,gst:r.gst_rate||0}];docs.set(r.id,d);}
 for(const r of s.salesReturns){const movement=movements.get(JSON.stringify(["return",r.id])),sale=sales.get(r.sale_id);const d=base("sr",r.id,r.id,businessDateOf(r.created_at),r.customer_id||sale?.customer_id||"");d.h.orig=r.sale_id;d.h.godown=movement?.to_location_id||"";d.lines=[{...line(r.product_id,"sr"),qty:r.quantity||1,rate:r.refund_amount/(r.quantity||1),gst:0,cond:r.condition}];docs.set(r.id,d);}
 for(const e of [...s.operationalEvents].reverse()){
  const d=e.after_state?.voucher_document as VoucherDocument|undefined;if(!d||!F[d.form])continue;
  const primary=e.after_state?.primary_record as Record<string,unknown>|undefined;
  const id=String(primary?.purchaseId||primary?.saleId||primary?.slipId||primary?.receiveId||primary?.movementId||primary?.returnId||d.recordId||d.id);
  docs.set(id,{...d,id,recordId:id,confirmed:true,h:{...d.h,vchr:docs.get(id)?.h.vchr||(d.h.vchr==="Auto on confirmation"?id:d.h.vchr)}});
 }
 return Array.from(docs.values());
}
export function seedOriginal(s:Store,doc:VoucherDocument,original:VoucherDocument):VoucherDocument{
 return {...doc,h:{...doc.h,orig:original.recordId||original.id,party:original.h.party,godown:original.h.godown||doc.h.godown},lines:original.lines.map((l,i)=>{
  if(doc.form==="jr") {const issue=s.jobIssueSlips.find(row=>row.id===original.id);const issueLineId=l.issueLineId||s.jobIssueLineItems.find(row=>[original.id,issue?.job_id].includes(row.job_issue_id)&&row.product_passport_id===l.pid)?.id;const prior=s.jobReceiveLines.filter(r=>issueLineId?r.job_issue_line_item_id===issueLineId:r.product_passport_id===l.pid&&s.jobReceives.some(header=>header.id===r.job_receive_id&&[original.id,issue?.job_id].includes(header.job_issue_id))).reduce((a,r)=>a+r.quantity_received+r.quantity_rejected,0);return {...l,issueLineId,id:crypto.randomUUID(),issued:number(l.qty),prev:prior,received:Math.max(0,number(l.qty)-prior),damaged:0,gst:0};}
  const returned=doc.form==="pr"?s.purchaseReturns.filter(r=>r.purchase_entry_id===(original.recordId||original.id)&&r.product_id===l.pid&&r.status==='posted').reduce((a,r)=>a+number(r.quantity),0):s.salesReturns.filter(r=>r.sale_id===original.id&&r.product_id===l.pid).reduce((a,r)=>a+number(r.quantity),0);
  const remaining=Math.max(0,number(l.qty)-returned);return {...l,id:crypto.randomUUID(),orig_qty:remaining,qty:i===0?Math.min(1,remaining):0,cond:"Back to stock"};
 })};
}
