export type InvoiceProgress={status:string;stage?:string;started_at?:string;created_at?:string;asset_ids?:string[]};
export function invoiceProgressLabel(run?:InvoiceProgress){
  if(!run)return {label:'Checking invoice status…',busy:false};
  if(run.status==='queued')return {label:'Queued',busy:true};
  if(['processing','running'].includes(run.status))return {label:'Reading invoice…',busy:true};
  if(['completed','needs_review','stale'].includes(run.status))return {label:'Needs review',busy:false};
  if(['failed','cancelled'].includes(run.status))return {label:'Failed / Retry',busy:false};
  return {label:'Status unavailable · open draft',busy:false};
}
export function purchaseMatches(h:Record<string,unknown>,id:string,query:string){
  return [h.supplier_name,h.bill_no,h.vchr,id].join(' ').toLowerCase().includes(query.trim().toLowerCase());
}
