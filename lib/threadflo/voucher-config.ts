import { saleTax, voucherTotalsFromTax } from "@/lib/tax/sales";
import type { GstSnapshot } from "@/lib/tax/gst";
import type { InvoiceOCRLineItem } from "@/lib/invoice-ocr";
import type { Invoice } from "@/lib/vision/contracts";
import type { OperationalFormKey } from "@/lib/operational-form-registry";
export type VoucherKey = "pe" | "pr" | "ji" | "jr" | "gt" | "si" | "sr";
export type FieldDefinition = [string, string, string?];
export type VoucherLine = { id: string; pid: string; name: string; code: string; photo?: string; itemMasterId?: string; category?: string; issueLineId?: string; sourceVersionId?: string; needsSetup?: boolean; [key: string]: string | number | boolean | undefined };
export type VoucherDocument = { taxSnapshot?: GstSnapshot; extractedInvoice?: Invoice; capturedPurchaseLines?: Record<string, InvoiceOCRLineItem>; id: string; form: VoucherKey; h: Record<string,string | number | boolean>; lines: VoucherLine[]; conf: Record<string,"h"|"w"|"u">; history: {title:string; detail:string}[]; source?: string; sourceUrl?: string; sourceTotal?: number; recordId?: string; confirmed?: boolean; posted?: Record<string,string>; reviewHolds?: { field: string; message: string }[]; };
export type VoucherDefinition = {name:string;pre:string;pt:string;taxed:number;tabs:string[];line:string[];confirm:string;icon:string;from?:VoucherKey;[key:string]:string|string[]|number|undefined};
export const FD: Record<string,FieldDefinition> = {series:['Series','select','series'],vchr:['Document number','ro'],bill_no:['Supplier invoice number','text'],party:['Supplier','select','party'],party_ro:['Supplier','ro'],date:['Date','date'],acc_date:['Accounting date','date'],godown:['Receiving location','select','godowns'],inv_ac:['Inventory A/C','select','inv_ac'],agent:['Agent','text'],pos:['Place of supply','ro'],reverse:['Reverse charge','toggle'],
 freight:['Delivery charge','num'],packing:['Packing charge','num'],other_ch:['Other charges','num'],discount_ch:['Overall discount','num'],tcs:['TCS %','num'],tds:['TDS %','num'],
 transporter:['Transporter','text'],lr_no:['Transport receipt number','text'],lr_date:['Transport receipt date','date'],vehicle:['Vehicle no.','text'],eway:['E-way bill no.','text'],parcels:['Number of packages','num'],weight:['Weight (kg)','num'],
 supplier_gstin:['Supplier GSTIN','text'],buyer_gstin:['Buyer GSTIN','text'],remarks:['Remarks','text'],
 orig:['Select original record','select','orig'],reason:['Reason','select','reasons'],settlement:['Settlement','select','settlement'],
 stage:['Production step','select','stages'],job_ac:['Job A/C','select','job_ac'],expected:['Expected completion','date'],out_design:['Item being produced','text'],given_by:['Given by','text'],packed_by:['Packed by','text'],party_chl:['Job worker’s reference number','text'],rate_status:['Is the rate still right?','select','rate_status'],
 from:['From location','select','godowns'],to:['To location','select','godowns'],
 sale_type:['Sale type','select','sale_type'],mobile:['Mobile','text'],sales_ac:['Sales A/C','select','sales_ac'],salesperson:['Salesperson','select','staff'],
 advance:['Advance received','num'],pay_upi:['UPI','num'],pay_cash:['Cash','num'],pay_card:['Card','num'],due_date:['Balance due by','date'],balance:['Balance due','ro'],outcome:['Outcome','select','outcome']};
export const LD: Record<string,FieldDefinition> = {qty:['Qty','num'],unit:['Unit','select','units'],rate:['Rate','num'],disc:['Disc %','num'],hsn:['HSN','text'],gst:['GST %','select','gst'],note:['Note / alteration','text'],orig_qty:['Original quantity','ro'],issued:['Materials sent','ro'],prev:['Previously received','ro'],received:['Quantity received now','num'],damaged:['Damaged','num'],cond:['Condition','select','cond']};
export const SRC: Record<string,string[]> = {series:['MAIN'],godowns:[],inv_ac:['Purchase A/C','Purchase - Interstate','Purchase - Local'],reasons:['Damaged','Wrong colour','Short length','Sent more than ordered','Other'],settlement:['Pending supplier confirmation','Debit note now','Adjust against next bill','Refund received'],stages:['Dyeing','Printing','Embroidery','Stitching','Finishing'],job_ac:['Job work A/C','Embroidery charges','Stitching charges'],rate_status:['Accepted','Needs revision'],sale_type:['Retail','Wholesale','Credit'],sales_ac:['Sales A/C','Sales - Local','Sales - Interstate'],staff:[],outcome:['Exchange','Store credit','Refund','Adjust against balance','Decide later'],units:['pcs','set','mtr','kg'],gst:['0','5','12','18'],cond:['Back to stock','Damaged','Needs repair']};
const TR = ["transporter","lr_no","lr_date","vehicle","eway","parcels","weight"];
export const F: Record<VoucherKey,VoucherDefinition> = {
 pe:{name:'New purchase',pre:'PE',pt:'supplier',taxed:1,tabs:['Header','Items','Charges','Transport','Other','Review'],Header:['series','vchr','bill_no','party','date','acc_date','godown','inv_ac','agent','pos','reverse'],Charges:['freight','packing','other_ch','discount_ch'],Transport:TR,Other:['supplier_gstin','buyer_gstin','remarks'],line:['qty','unit','rate','disc','hsn','gst'],confirm:'Confirm purchase',icon:'package'},
 pr:{name:'Return to supplier',pre:'PR',pt:'supplier',taxed:1,tabs:['Header','Items','Charges','Transport','Review'],Header:['series','vchr','orig','party_ro','date','godown','inv_ac','reason','settlement'],Charges:['freight','other_ch'],Transport:TR,line:['orig_qty','qty','rate','disc','hsn','gst'],confirm:'Confirm return',icon:'undo-2',from:'pe'},
 ji:{name:'Job issue',pre:'JI',pt:'job worker',taxed:0,tabs:['Header','Items','Other','Review'],Header:['series','vchr','date','party','stage','godown','job_ac','expected','out_design'],Other:['given_by','packed_by','remarks'],line:['qty','unit','rate'],confirm:'Issue job',icon:'arrow-up-right'},
 jr:{name:'Job receive',pre:'JR',pt:'job worker',taxed:1,tabs:['Header','Items','Charges','Review'],Header:['series','vchr','orig','party_ro','date','godown','job_ac','party_chl','rate_status'],Charges:['tds','other_ch'],line:['issued','prev','received','damaged','rate','gst'],confirm:'Receive',icon:'arrow-down-left',from:'ji'},
 gt:{name:'Move stock',pre:'GT',pt:'',taxed:0,tabs:['Header','Items','Transport','Review'],Header:['series','vchr','date','from','to'],Transport:TR,line:['qty','unit','rate'],confirm:'Transfer',icon:'truck'},
 si:{name:'New sale',pre:'SI',pt:'customer',taxed:1,tabs:['Customer','Items','Charges','Payment','Transport','Review'],Customer:['series','vchr','date','sale_type','party','mobile','godown','sales_ac','salesperson','pos'],Charges:['freight','packing','discount_ch','tcs'],Payment:['advance','pay_upi','pay_cash','pay_card','due_date','balance'],Transport:['transporter','lr_no','vehicle','eway'],line:['qty','unit','rate','disc','hsn','gst','note'],confirm:'Confirm sale',icon:'shopping-bag'},
 sr:{name:'Customer return',pre:'SR',pt:'customer',taxed:1,tabs:['Header','Items','Review'],Header:['series','vchr','orig','party_ro','date','godown','inv_ac','outcome'],line:['orig_qty','qty','rate','gst','cond'],confirm:'Confirm return',icon:'undo-2',from:'si'},
};
export const FORM_KEYS: Record<VoucherKey,OperationalFormKey> = {pe:"purchase_entry",pr:"purchase_return",ji:"job_issue",jr:"job_receive",gt:"godown_transfer",si:"sales_invoice",sr:"sales_return"};
export const FORM_ROUTES: Record<VoucherKey,string> = {pe:"/purchase/purchase-entry",pr:"/purchase/purchase-returns",ji:"/production/job-issue",jr:"/production/job-receive",gt:"/production/godown-transfer",si:"/sales/record-sale",sr:"/sales/sales-returns"};
export const number = (v: unknown) => Number.isFinite(Number(v)) ? Number(v) : 0;
export function calculate(doc: VoucherDocument, interstate: boolean) {
 if (doc.form === "si") {
   const reviewed = doc.taxSnapshot || (doc.h.gst_reviewed === true ? saleTax(doc).snapshot : null);
   if (reviewed) return voucherTotalsFromTax(doc, reviewed);
   if (doc.h.gst_reviewed === true) doc = { ...doc, lines: doc.lines.map(line => ({ ...line, gst: undefined })) };
 }
 const f=F[doc.form], h=doc.h;
 const T={qty:0,gross:0,disc:0,taxable:0,cgst:0,sgst:0,igst:0};
 const lines=doc.lines.map((l): VoucherLine & {taxable:number;tax:number;amount:number}=>{const qty=number(doc.form==="jr"?l.received:l.qty),gross=qty*number(l.rate),discount=gross*number(l.disc)/100,discounted=gross-discount,inclusive=doc.form==="si"&&h.tax_inclusive===true,taxable=inclusive?discounted/(1+number(l.gst)/100):discounted,tax=f.taxed&&!h.reverse?taxable*number(l.gst)/100:0;
 T.qty+=qty;T.gross+=gross;T.disc+=discount;T.taxable+=taxable;if(interstate)T.igst+=tax;else{T.cgst+=tax/2;T.sgst+=tax/2;}return {...l,taxable,tax,amount:taxable+tax};});
 const overallDiscount=doc.form==='pe'&&h.discount_percent!==undefined&&h.discount_percent!==''?T.taxable*number(h.discount_percent)/100:number(h.discount_ch);
 const rawCharges=number(h.freight)+number(h.packing)+number(h.other_ch)-overallDiscount;
 const includedRate=T.taxable>0?(T.cgst+T.sgst+T.igst)/T.taxable:0;
 const charges=doc.form==="si"&&h.tax_inclusive===true?rawCharges/(1+includedRate):rawCharges;
 const goodsTaxable=T.taxable,lineTax=T.cgst+T.sgst+T.igst;
 // Invoice-level discounts reduce the GST base, while supplier freight, packing,
 // and other incidental charges increase it. Allocate that net adjustment at
 // the effective GST rate of the goods (exact for a single-rate invoice and a
 // proportional allocation for mixed-rate invoices).
 const effectiveGstRate=goodsTaxable>0?lineTax/goodsTaxable:0;
 const purchaseChargeTax=['freight','packing','other_ch'].reduce((sum,key)=>{
   const supplied=h[`${key}_gst`],rate=supplied!==undefined&&supplied!==''?number(supplied)/100:effectiveGstRate;
   return sum+number(h[key])*rate;
 },0)-overallDiscount*effectiveGstRate;
 const chargeTax=f.taxed&&!h.reverse?(doc.form==='pe'?purchaseChargeTax:charges*effectiveGstRate):0;
 if(interstate)T.igst+=chargeTax;else{T.cgst+=chargeTax/2;T.sgst+=chargeTax/2;}
 const taxable=goodsTaxable+charges,base=taxable+T.cgst+T.sgst+T.igst,tcs=base*number(h.tcs)/100,tds=goodsTaxable*number(h.tds)/100,pre=base+tcs-tds;
 const explicitRounding=doc.form==='pe'&&h.round_off!==undefined&&h.round_off!==''&&Number.isFinite(Number(h.round_off));
 const net=explicitRounding?Math.round((pre+number(h.round_off))*100)/100:f.taxed?Math.round(pre):pre;
 const paid=number(h.advance)+number(h.pay_upi)+number(h.pay_cash)+number(h.pay_card);
 return {lines,...T,overallDiscount,goodsTaxable,taxable,charges,chargeTax,tcs,tds,net,round:net-pre,paid,balance:net-paid};
}
export function validateVoucher(doc: VoucherDocument): string[] {
 const f=F[doc.form], h=doc.h, errors:string[]=[];
 if(f.pt&&!doc.h.party&&doc.form!=="si")errors.push(`Choose the ${f.pt}`);
 if(f.from&&!doc.h.orig)errors.push("Select the original record");
 if(!doc.lines.some(l=>number(doc.form==="jr"?l.received:l.qty)>0 || (doc.form==="jr"&&number(l.damaged)>0)))errors.push("Add at least one item");
 if(doc.lines.some(l=>l.needsSetup))errors.push("Set up every new item before saving");
 if(doc.form==="pe"&&!String(doc.h.bill_no||"").trim())errors.push("Enter the supplier invoice number");
 if(doc.form==="gt"&&(!doc.h.from||!doc.h.to||doc.h.from===doc.h.to))errors.push("Choose different From and To locations");
 if(doc.form!=="gt"&&!doc.h.godown)errors.push("Choose a location");
 for(const l of doc.lines){if(number(l.qty)<0||number(l.received)<0||number(l.damaged)<0||number(l.rate)<0)errors.push(`${l.name}: quantities and rates cannot be negative`);if(number(l.disc)<0||number(l.disc)>100)errors.push(`${l.name}: discount must be between 0 and 100%`);if((doc.form==="pr"||doc.form==="sr")&&number(l.qty)>number(l.orig_qty))errors.push(`${l.name}: return exceeds remaining quantity`);if(doc.form==="jr"&&number(l.received)+number(l.damaged)>number(l.issued)-number(l.prev))errors.push(`${l.name}: receipt exceeds the open quantity`);}
 if(!String(doc.h.date||"").match(/^\d{4}-\d{2}-\d{2}$/)||!Number.isFinite(Date.parse(String(doc.h.date))))errors.push("Enter a valid document date");
 for(const l of doc.lines){for(const key of ["qty","received","damaged","rate","disc","gst"]){if(l[key]!==undefined&&l[key]!==""&&!Number.isFinite(Number(l[key])))errors.push(`${l.name}: enter a valid ${key}`);}if(number(l.gst)<0||number(l.gst)>100)errors.push(`${l.name}: tax must be between 0 and 100%`);}
 for(const key of ["freight","packing","other_ch","discount_ch","advance","pay_upi","pay_cash","pay_card","tcs","tds"]){if(doc.h[key]!==undefined&&(!Number.isFinite(Number(doc.h[key]))||number(doc.h[key])<0))errors.push(`${FD[key][0]} must be a positive number or zero`);}
 if(h.discount_percent!==undefined&&h.discount_percent!==''&&(!Number.isFinite(Number(h.discount_percent))||number(h.discount_percent)<0||number(h.discount_percent)>100))errors.push('Overall discount must be between 0 and 100%.');
 if(calculate(doc,false).net<0)errors.push("Discounts cannot exceed the document total");
 if(doc.form==='pe'&&doc.h.round_off!==undefined&&doc.h.round_off!==''&&(!Number.isFinite(Number(doc.h.round_off))||Math.abs(number(doc.h.round_off))>1))errors.push('Round off must be between -1 and 1. Correct item amounts or charges for larger differences.');
 if(doc.form==='pe')for(const key of ['freight_gst','packing_gst','other_ch_gst'])if(doc.h[key]!==undefined&&doc.h[key]!==''&&(!Number.isFinite(Number(doc.h[key]))||number(doc.h[key])<0||number(doc.h[key])>100))errors.push('Charge GST must be between 0 and 100%.');
 return Array.from(new Set(errors));
}
