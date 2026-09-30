import {performance} from 'node:perf_hooks';
import {recordDocuments,type Store} from '../lib/threadflo/data';
import {buildMasterSearchIndex} from '../lib/master-search';

// Synthetic scale test, not a production/network benchmark. No business data.
export function fixture(count=1000):Store {
 const products=Array.from({length:count},(_,i)=>({id:`p${i}`,title:`Saree ${i}`,category:'Saree',status:'in_stock',business_product_code:`SKU${i}`,current_entity_id:'entity',current_location_id:'location'}));
 const purchases=Array.from({length:count},(_,i)=>({id:`buy${i}`,company_entity_id:'entity',supplier_id:'supplier',invoice_number:`INV${i}`,invoice_date:'2026-09-01',created_at:'2026-09-01T00:00:00Z',status:'confirmed',total:525}));
 const purchaseLines=Array.from({length:count*5},(_,i)=>({id:`line${i}`,purchase_entry_id:`buy${Math.floor(i/5)}`,product_id:`p${i%count}`,raw_description:'Saree',quantity:1,unit:'pcs',rate:100,gst_rate:5,location_id:'location'}));
 return {businessGroup:{id:'synthetic'},activeEntityId:'entity',products,purchases,purchaseLines,itemMasters:[],productVersions:[],inventoryUnits:products.map(p=>({id:`u${p.id}`,product_id:p.id,status:'in_stock',quantity:1,location_id:'location'})),media:[],saleEntries:[],saleLines:[],movements:[],parties:[],jobs:[],jobIssueSlips:[],jobIssueLineItems:[],jobReceiveRecords:[],purchaseReturns:[],salesReturns:[],operationalEvents:[],customerPassports:[],locations:[],personProfiles:[],getCurrentProductVersion:()=>null} as unknown as Store;
}
function measure(name:string,work:()=>unknown){const times:number[]=[];let result:unknown;for(let i=0;i<9;i++){const start=performance.now();result=work();times.push(performance.now()-start);}const sorted=[...times].sort((a,b)=>a-b);return {name,medianMs:+sorted[4].toFixed(2),p95Ms:+sorted[8].toFixed(2),runs:times.map(t=>+t.toFixed(2)),rows:Array.isArray(result)?result.length:null};}
if(process.argv[1]?.endsWith('performance-benchmark.ts')){
const s=fixture();
console.log(JSON.stringify({kind:'synthetic CPU only',products:s.products.length,purchases:s.purchases.length,lines:s.purchaseLines.length,inputBytes:Buffer.byteLength(JSON.stringify(s)),results:[measure('record documents (fresh snapshot)',()=>recordDocuments({...s,purchases:[...s.purchases]})),measure('record documents (unchanged snapshot)',()=>recordDocuments(s)),measure('master search index',()=>buildMasterSearchIndex(s,'owner',[]))]},null,2));
}
