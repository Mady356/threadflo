import type { VoucherKey } from './voucher-config';
export type OperationStep = { key:string; title:string; fields:string[] };
export const STEPS: Record<VoucherKey, OperationStep[]> = {
 pe:[{key:'supplier',title:'Supplier and invoice',fields:['party','bill_no','date','godown']},{key:'items',title:'Items',fields:[]},{key:'optional',title:'Optional details',fields:[]}],
 pr:[{key:'original',title:'Select original purchase',fields:['orig']},{key:'items',title:'Items',fields:[]},{key:'reason',title:'Reason',fields:['reason','remarks','godown']}],
 ji:[{key:'worker',title:'Job worker',fields:['party']},{key:'job',title:'Job details',fields:['stage','remarks','godown']},{key:'items',title:'Materials sent',fields:[]},{key:'output',title:'Expected output',fields:['out_design','expected']}],
 jr:[{key:'original',title:'Select job issue',fields:['orig']},{key:'sent',title:'What was sent',fields:[]},{key:'quantities',title:'Quantities',fields:['godown']},{key:'rates',title:'Rates and charges',fields:['rate_status','party_chl']}],
 gt:[{key:'from',title:'From',fields:['from']},{key:'to',title:'To',fields:['to']},{key:'items',title:'Items',fields:[]}],
 si:[{key:'customer',title:'Customer',fields:['mobile','party','godown']},{key:'catalog',title:'Show items',fields:[]},{key:'cart',title:'Cart',fields:[]},{key:'payment',title:'Payment',fields:['pay_upi','pay_cash','pay_card','due_date']}],
 sr:[{key:'original',title:'Select original sale',fields:['orig']},{key:'items',title:'Items',fields:[]},{key:'condition',title:'Condition',fields:['godown']}],
};
export const DOCUMENT_TITLES:Record<VoucherKey,string>={pe:'Purchase',pr:'Supplier return note',ji:'Job issue slip',jr:'Job receipt',gt:'Stock transfer note',si:'Tax invoice',sr:'Return note'};
export function fieldLabel(form:VoucherKey,key:string,fallback:string){
 if(key==='party'||key==='party_ro')return ['pe','pr'].includes(form)?'Supplier':['ji','jr'].includes(form)?'Job worker':'Customer';
 if(key==='godown')return form==='ji'?'From location':form==='si'?'Selling location':['pr','sr'].includes(form)?'Return location':'Receiving location';
 if(key==='orig')return STEPS[form][0].title;
 if(key==='date')return form==='pe'?'Invoice date':'Date';
 return fallback;
}
