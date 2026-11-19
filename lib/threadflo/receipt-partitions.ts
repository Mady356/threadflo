import {number,type VoucherLine} from './voucher-config';
export type ReceiptPartition={id:string;colour:string;size?:string;quantity:number;location:string;photo?:string;photoUploadId?:string};
export function receiptPartitions(line:VoucherLine):ReceiptPartition[]{
 if(!line.receiptPartitions)return [];
 try{const parsed=JSON.parse(String(line.receiptPartitions));if(Array.isArray(parsed)&&parsed.every(row=>row&&typeof row==='object'&&!Array.isArray(row)))return parsed;}catch{/* Validation reports malformed input instead of fabricating a partition. */}
 return [];
}
export function partitionErrors(line:VoucherLine){
 const rows=receiptPartitions(line),errors:string[]=[];
 if(line.receiptPartitions&&((!rows.length&&String(line.receiptPartitions)!=='[]')||rows.length>50))errors.push(`${line.name}: review colour quantities.`);
 if(new Set(rows.map(row=>row.id)).size!==rows.length)errors.push(`${line.name}: duplicate colour group.`);
 const measured=['m','mtr','metre','meter','kg','g','litre','l'].includes(String(line.unit||'pcs').toLowerCase());
 for(const row of rows)if(typeof row.id!=='string'||!row.id||typeof row.colour!=='string'||row.colour.length>80||(row.size!=null&&(typeof row.size!=='string'||row.size.length>80))||!Number.isFinite(row.quantity)||row.quantity<0||row.quantity>1000000||Math.abs(row.quantity*1000-Math.round(row.quantity*1000))>1e-6||(!measured&&!Number.isInteger(row.quantity)))errors.push(`${line.name}: check colour, size and quantity.`);
 if(rows.reduce((sum,row)=>sum+number(row.quantity),0)>Number(line.receivedQty??line.qty))errors.push(`${line.name}: colour quantities exceed received quantity.`);
 return errors;
}
export function partitionIntent(line:VoucherLine){return receiptPartitions(line).map(({id,colour,size,quantity,location})=>({id,colour,...(size?{size}:{}),quantity,location}));}
