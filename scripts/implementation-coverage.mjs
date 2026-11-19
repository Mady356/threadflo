/** Registry-to-code inventory, NOT a claim of verified visual/functional parity. */
import {readFile,writeFile,access} from 'node:fs/promises';
import assert from 'node:assert/strict';
const root=new URL('../',import.meta.url),folder='docs/implementation/2026-11-17/';
const registry=JSON.parse(await readFile(new URL(folder+'Threadflo_Screen_Registry.json',root),'utf8'));
const ids=new Set(registry.screens.map(s=>s.id));
assert.equal(ids.size,631);assert.equal(registry.screens.filter(s=>s.kind==='app_state').length,630);
const guides=new Set(registry.reviewGuides.map(s=>s.id));
for(const s of registry.screens)for(const l of s.links)for(const r of l.reactions)for(const d of r.destinations)assert(ids.has(d.id)||guides.has(d.id),`Dangling design destination ${s.id} → ${d.id}`);
const rules={
 Purchase:[[/return|correction|adjustment/i,'return','/purchase/purchase-returns','components/threadflo/retail/PurchaseReturn.tsx','original purchase, exact stock, sold-minus-returned eligibility'],[/home|search|list|recorded filter|draft filter/i,'worklist','/purchase','components/threadflo/purchase-entry/PurchaseHome.tsx','authorised worklist + local durable drafts'],[/label/i,'labels','/purchase/inventory-master','components/threadflo/retail/PurchaseLabels.tsx','existing receipt/piece identities; printing never creates stock'],[/.*/,'entry','/purchase/purchase-entry','components/threadflo/purchase-entry/PurchaseEntry.tsx','durable invoice capture, extraction, reviewed receipt and idempotency']],
 Production:[[/transfer/i,'transfer','/production','components/threadflo/production/ProductionWorkspace.tsx','exact source/destination + original operation'],[/receive|received|consum|reconcil|output/i,'receive','/production/job-receive','components/threadflo/production/JobReceive.tsx','original issue, closed original-unit reconciliation; separate outputs'],[/order|planning/i,'planning','/production','components/threadflo/production/ProductionOrders.tsx','planning has no stock effects; immutable issue snapshot'],[/.*/,'issue','/production','components/threadflo/production/ProductionWorkspace.tsx','worker, custody, original stock + revision/CAS']],
 Sales:[[/order|advance|customisation|customization|sourc/i,'sales-order',null,null,'saved demand, revision, advance allocation, linked production and remaining invoicing'],[/return|refund|exchange|credit|correction/i,'return','/sales/sales-returns','components/threadflo/sales/SalesReturns.tsx','original sold line + cumulative eligibility; owner-held damaged policy'],[/draft/i,'draft','/sales/history','components/threadflo/sales/SalesHome.tsx','durable sales visit; draft name is not customer identity'],[/customer|contact/i,'customer','/sales','components/threadflo/sales/SalesCustomer.tsx','business-user-authorised picker; name required, optional phone; no OTP'],[/.*/,'sale','/sales','components/threadflo/sales/SalesWorkspace.tsx','exact piece, godown, prices, tax, receipts and idempotency']],
 More:[[/home/i,'home','/more','components/threadflo/More.tsx','four approved groups'],[/movement/i,'movements','/more/stock-movements','components/threadflo/StockMovementHistory.tsx','authorised immutable stock ledger'],[/godown|location/i,'location','/more/locations','components/threadflo/Admin.tsx','location master never creates stock'],[/supplier|customer|employee|worker|staff/i,'people','/more','components/threadflo/Masters.tsx','shared business masters; record identity + inline caller'],[/connect|bridge|tally|sync/i,'connections','/more/integrations','components/threadflo/Admin.tsx','accounting delivery separate; installed Windows Bridge handoff'],[/item|variant|design|stock|barcode|label/i,'item','/purchase/inventory-master','components/threadflo/ColourInventory.tsx','design, exact variant, permanent identity; no master stock creation'],[/.*/,'settings','/more/settings','components/threadflo/Admin.tsx','business permissions and record ownership']],
};
const matrix=[];
const correctedRoutes={
 '2188:12347':['/more/customers','components/threadflo/Customers.tsx'],
 '2188:12814':['/more/customers','components/threadflo/CustomerEditor.tsx'],
 '2188:23812':['/more/customers/[id]','components/threadflo/CustomerEditor.tsx'],
 '2188:17498':['/more/customers/[id]','components/threadflo/Customers.tsx'],
 '2188:24143':['/more/customers/[id]/account','components/threadflo/PartyAccount.tsx'],
 '2188:23982':['/more/parties/[id]/account','components/threadflo/PartyAccount.tsx'],
 '2188:22526':['/sales','components/threadflo/sales/CustomerProfile.tsx'],
 '2188:22551':['/sales','components/threadflo/sales/CustomerProfile.tsx'],
 '2188:13488':['/sales/drafts','components/threadflo/sales/DraftSales.tsx'],
 '2188:25207':['/sales/sales-returns','components/threadflo/sales/ReturnSettlement.tsx'],
 '2197:13256':['/sales/sales-returns','components/threadflo/sales/ReturnSettlement.tsx'],
 '2188:29889':['/sales/refunds','components/threadflo/sales/RefundDetails.tsx'],
 '2188:12513':['/sales/refunds','components/threadflo/sales/RefundDetails.tsx'],
};
for(const s of registry.screens){
 if(s.kind==='printable_document'){matrix.push({nodeId:s.id,module:s.module,name:s.name,kind:s.kind,status:'printable_asset',route:'/print',component:null});continue;}
 let [,family,route,component,validation]=rules[s.module].find(([pattern])=>pattern.test(s.name));
 const partialOrder=['2188:13512','2188:22749'].includes(s.id);
 if(partialOrder){route='/sales/orders';component='components/threadflo/sales/SalesOrders.tsx';validation='saved demand, immutable revisions, no stock reservation; advances, production conversion and invoicing not yet integrated';}
 if(correctedRoutes[s.id]){[route,component]=correctedRoutes[s.id];family='corrected-context';validation='scoped shared master/source records; SQL boundary and mocked browser evidence are separate; full connected state acceptance remains required';}
 if(component)await access(new URL(component,root));
 const sources={Purchase:['voucher_drafts','purchase_entries','capture_runs','inventory_units'],Production:['production_orders','production_jobs','production_job_events','inventory_units'],Sales:['sales_visits','sales_visit_lines','sales_receipts','sales_return_resolutions','inventory_units'],More:['products','customers','external_parties','inventory_locations','inventory_movements']};
 matrix.push({nodeId:s.id,module:s.module,name:s.name,kind:s.kind,family,route,component,status:partialOrder?'partial_workflow':component?'mapped_unverified':'missing_workflow',sourceData:partialOrder?['sales_orders','sales_order_revisions','sales_order_operations']:component?sources[s.module]:[],validation,actions:[...new Set(s.links.map(l=>l.label).filter(Boolean))],visualEvidence:null,functionalEvidence:null,notes:partialOrder?'Core demand save/revision/cancellation is implemented and SQL tested. This is not the complete advance, fulfilment and invoice workflow.':component?'Existing implementation candidate. State-specific parity and transitions must be verified; mapping is not acceptance.':'No complete Sales Order fulfilment/advance/invoice workflow. Do not substitute a confirmed Sales visit.'});
}
const output={sourceReview:registry.reviewDate,reference:{width:390,height:844},generatedBy:'scripts/implementation-coverage.mjs',acceptance:'Every app state requires both real-data functional evidence and reference screenshot evidence. Mapped is not complete.',screens:matrix};
if(process.argv.includes('--write'))await writeFile(new URL(folder+'coverage.json',root),JSON.stringify(output,null,2)+'\n');
const counts=matrix.reduce((r,s)=>(r[s.status]=(r[s.status]||0)+1,r),{});console.log({appStates:630,printableDocuments:1,...counts});
if(process.argv.includes('--require-complete'))assert(matrix.every(s=>['verified','printable_asset','external_handoff'].includes(s.status)),'Implementation acceptance is incomplete; consult coverage.json.');
