import assert from 'node:assert/strict';
import { enrichPurchaseRecords } from '../lib/server/purchase-records-summary';
import type { OperationalActor } from '../lib/server/operational/authz';

const actor = { businessId:'business', businessGroupId:'group', userId:'actor', role:'owner', isDemo:false } as OperationalActor;
type Row = Record<string, unknown>;
const tables: Record<string, Row[]> = {
  purchase_entries: [
    {id:'actual',business_group_id:'group',company_entity_id:'branch',invoice_number:'INVOICE-REAL',invoice_date:'2026-05-27',total:'525.00',purchase_line_items:[{quantity:'3',unit:'pcs'},{quantity:'2',unit:'pcs'}]},
    {id:'mixed',business_group_id:'group',company_entity_id:'branch',invoice_number:'MANUAL-REAL',total:0,purchase_line_items:[{quantity:'1.25',unit:'m'},{quantity:'2',unit:'pcs'},{quantity:1,unit:null}]},
    {id:'missing',business_group_id:'group',company_entity_id:'branch',invoice_number:null,total:null,purchase_line_items:[{quantity:null,unit:'pcs'}]},
    {id:'foreign',business_group_id:'other-group',company_entity_id:'branch',invoice_number:'PRIVATE',total:999,purchase_line_items:[{quantity:50,unit:'pcs'}]},
    {id:'other-branch',business_group_id:'group',company_entity_id:'other-branch',invoice_number:'PRIVATE',total:999,purchase_line_items:[{quantity:50,unit:'pcs'}]},
  ],
  purchase_invoice_receipts: [
    {purchase_id:'actual',business_id:'business','document->h->>company_entity_id':'branch',header:{vchr:'PUR-ACTUAL'}},
    {purchase_id:'actual',business_id:'other-business','document->h->>company_entity_id':'branch',header:{vchr:'FOREIGN-REFERENCE'}},
    {purchase_id:'mixed',business_id:'business','document->h->>company_entity_id':'branch',header:{vchr:'Auto on confirmation'}},
  ],
};
const calls: Array<{table:string;projection:string;filters:Array<[string,unknown]>}> = [];
function client(fail = false) {
  return {from(table:string) {
    const filters:Array<[string,unknown]>=[], call={table,projection:'',filters};
    calls.push(call);
    const query = {
      select(projection:string) { call.projection=projection; return query; },
      eq(key:string,value:unknown) { filters.push([key,value]); return query; },
      in(key:string,values:unknown[]) { filters.push([key,values]); return query; },
      then(resolve:(value:unknown)=>unknown) {
        const rows=(tables[table]||[]).filter(row=>filters.every(([key,value])=>Array.isArray(value)?value.includes(row[key]):row[key]===value));
        return Promise.resolve({data:rows,error:fail?{message:'unavailable'}:null}).then(resolve);
      },
    };
    return query;
  }} as unknown as Parameters<typeof enrichPurchaseRecords>[0];
}

async function main() {
  const input=['actual','mixed','missing','foreign','other-branch'].map(purchase_id=>({purchase_id,document:{sourceTotal:999,lines:[]}})),
    before=structuredClone(input),
    enriched=await enrichPurchaseRecords(client(),actor,'branch',input);
  assert.deepEqual(input,before,'Recorded-page enrichment does not mutate the retained source documents');
  assert.deepEqual(enriched[0].summary,{reference:'PUR-ACTUAL',invoice:'INVOICE-REAL',invoiceDate:'2026-05-27',quantities:[{unit:'pcs',quantity:5}],total:525},'Original invoice quantity/full liability are read from canonical records, independent of received pieces or OCR source total');
  assert.deepEqual(enriched[1].summary,{reference:null,invoice:'MANUAL-REAL',invoiceDate:null,quantities:[{unit:'m',quantity:1.25},{unit:'pcs',quantity:2},{unit:null,quantity:1}],total:0},'Mixed and unknown units remain distinct; manual purchase without a source total keeps the actual zero total and no invented reference');
  assert.deepEqual(enriched[2].summary,{reference:null,invoice:null,invoiceDate:null,quantities:[],total:null},'Absent values remain unavailable rather than fabricated zero/pieces');
  assert.equal(enriched[3].summary,undefined,'Foreign business-group purchase is not adopted');
  assert.equal(enriched[4].summary,undefined,'Other-branch purchase is not adopted');
  assert(calls[0].filters.some(([key,value])=>key==='business_group_id'&&value===actor.businessGroupId));
  assert(calls[0].filters.some(([key,value])=>key==='company_entity_id'&&value==='branch'));
  assert(calls[1].filters.some(([key,value])=>key==='business_id'&&value===actor.businessId));
  assert(calls[1].filters.some(([key,value])=>key==='document->h->>company_entity_id'&&value==='branch'));
  assert.equal(calls[1].projection,'purchase_id,header:document->h','Read only the saved header, not full private image/source payloads');
  calls.length=0;
  assert.deepEqual(await enrichPurchaseRecords(client(),actor,'branch',[]),[]);
  assert.equal(calls.length,0,'Empty recorded page needs no extra database reads');
  await assert.rejects(enrichPurchaseRecords(client(true),actor,'branch',input),/Recorded purchase details unavailable/,'Read errors cannot become a successful fabricated summary');
  console.log('PASS scoped Purchase records summaries: actual identity/full liability/units, manual and missing values, cross-business/entity fences, select-only reads and errors.');
}
void main().catch(error=>{console.error(error);process.exitCode=1;});
