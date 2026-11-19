/** Acceptance inventory. A source mapping is never an acceptance assertion. */
import { readFile, access } from 'node:fs/promises';
import assert from 'node:assert/strict';
const root = new URL('../', import.meta.url);
const read = async (path) => JSON.parse(await readFile(new URL(path, root), 'utf8'));
const registry = await read('docs/implementation/2026-11-17/Threadflo_Screen_Registry.json');
const coverage = await read('docs/implementation/2026-11-17/coverage.json');
const found = new Map(coverage.screens.map(s => [s.nodeId, s]));
const groups = [
  ['S-01', 'Sales Order lifecycle', /order|advance|customisation|customization|sourc/i, 'Sales', '/sales/orders', 'sales/SalesOrders.tsx', ['/api/sales/orders','/api/production/orders'], ['sales_orders','sales_order_revisions','production_orders'], ['scripts/sales-order-tests.ts','scripts/production-planning-tests.ts']],
  ['S-02', 'Checkout', /checkout|invoice review|create invoice|bill review|payment/i, 'Sales', '/sales', 'sales/SalesWorkspace.tsx', ['/api/sales/visits'], ['sales_visits','sales_visit_lines','sales_receipts'], ['scripts/retail-sales-tests.ts','scripts/sales-connected-tests.ts']],
  ['S-03', 'Returns and financial adjustments', /return|refund|exchange|credit|correction/i, 'Sales', '/sales/sales-returns', 'sales/SalesReturns.tsx', ['/api/sales/visits','/api/sales/refunds'], ['sales_return_resolutions','sales_returns','sales_receipts'], ['scripts/sales-refund-tests.ts','scripts/sales-refund-browser-tests.cjs']],
  ['S-04', 'Sales drafts', /draft/i, 'Sales', '/sales/drafts', 'sales/DraftSales.tsx', ['/api/sales/drafts'], ['sales_visits'], ['scripts/workflow-correction-tests.ts']],
  ['S-07', 'Customer context', /customer|contact/i, 'Sales', '/sales', 'sales/CustomerProfile.tsx', ['/api/sales/customer-profile','/api/sales/customers'], ['customers','sales_customer_notes','sales_visits'], ['scripts/customer-account-browser-tests.cjs']],
  ['S-06', 'Issued invoice records', /issued|recorded|invoice details|invoice actions|share invoice/i, 'Sales', '/sales?visit=:id', 'sales/SalesBill.tsx', ['/api/sales/visits'], ['sales_visits','sales_receipts'], ['scripts/sales-connected-tests.ts']],
  ['S-05', 'Catalogue and cart', /.*/, 'Sales', '/sales', 'sales/SalesCatalogue.tsx', ['/api/sales/catalogue'], ['products','inventory_units','sales_visits'], ['scripts/final-redesign-tests.ts','scripts/design-fidelity-browser-tests.cjs']],
  ['PU-04', 'Purchase return', /return|correction|adjustment/i, 'Purchase', '/purchase/purchase-returns', 'retail/PurchaseReturn.tsx', ['/api/retail/purchase-return'], ['purchase_returns','purchase_entries','inventory_units'], ['scripts/purchase-partition-tests.ts']],
  ['PU-03', 'Recorded purchase and originals', /recorded|original|label|share|print/i, 'Purchase', '/purchase/purchase-entry?purchase=:id', 'retail/RecordedPurchase.tsx', ['/api/purchase-invoices'], ['purchase_entries','capture_assets','inventory_units'], ['scripts/retail-purchase-browser-tests.cjs']],
  ['PU-01', 'Purchase preview', /preview|confirm/i, 'Purchase', '/purchase/purchase-entry', 'retail/PurchaseReview.tsx', ['/api/retail/purchase'], ['purchase_entries','purchase_line_items','inventory_units'], ['scripts/retail-purchase-tests.ts']],
  ['PU-02', 'Purchase capture and item review', /.*/, 'Purchase', '/purchase/purchase-entry', 'purchase-entry/PurchaseEntry.tsx', ['/api/capture/assets','/api/purchase-invoices'], ['voucher_drafts','capture_runs','capture_assets','purchase_entries'], ['scripts/retail-purchase-browser-tests.cjs']],
  ['PR-05', 'Transfer lifecycle', /transfer/i, 'Production', '/production?section=transfer', 'production/TransferWorkspace.tsx', ['/api/production/transfers'], ['stock_transfers','inventory_units','inventory_movements'], ['scripts/transfer-lifecycle-tests.ts']],
  ['PR-07', 'Job Receive', /receive|received|consum|reconcil|output/i, 'Production', '/production?job=:id', 'production/JobReceive.tsx', ['/api/production/workspace','/api/production/receive-batch'], ['production_jobs','production_job_events','inventory_units'], ['scripts/production-planning-tests.ts','scripts/final-redesign-browser-tests.cjs']],
  ['PR-02', 'Production planning', /order|planning|plan /i, 'Production', '/production?section=orders', 'production/ProductionOrders.tsx', ['/api/production/orders'], ['production_orders','sales_orders'], ['scripts/production-planning-tests.ts']],
  ['PR-01', 'Job Issue', /.*/, 'Production', '/production/job-issue', 'production/JobIssueComposer.tsx', ['/api/production/workspace'], ['production_jobs','production_job_events','inventory_units'], ['scripts/production-workspace-tests.ts']],
  ['M-01', 'Employees', /employee|staff/i, 'More', '/more/staff', 'Employees.tsx', ['/api/workspace/employees'], ['employees'], ['scripts/workflow-correction-tests.ts']],
  ['M-02', 'Workers', /worker|karigar/i, 'More', '/more/karigars', 'MasterRecords.tsx', ['/api/operational/query'], ['external_parties','production_jobs'], ['scripts/design-fidelity-browser-tests.cjs']],
  ['M-04', 'Accounts', /account|balance|settlement/i, 'More', '/more/parties/:id/account', 'PartyAccount.tsx', ['/api/workspace/party-account'], ['sales_visits','purchase_entries','accounting_transactions'], ['scripts/customer-account-browser-tests.cjs']],
  ['M-03', 'Customers and suppliers', /supplier|customer/i, 'More', '/more/customers', 'Customers.tsx', ['/api/sales/customers','/api/operational/query'], ['customers','external_parties'], ['scripts/customer-account-browser-tests.cjs']],
  ['M-05', 'Godowns', /godown|location/i, 'More', '/more/locations', 'Godowns.tsx', ['/api/workspace/godowns'], ['inventory_locations'], ['scripts/final-redesign-browser-tests.cjs']],
  ['M-07', 'Connections', /connect|bridge|tally|sync/i, 'More', '/more/integrations', 'Connections.tsx', ['/api/bridge/context'], ['bridge_devices','accounting_transactions'], ['scripts/bridge-test-runner.cjs']],
  ['M-08', 'Naming', /naming|code rule|codes.*names|find.*code/i, 'More', '/more/naming-logic', 'CodeRules.tsx', ['/api/workspace/code-rules'], ['item_code_rules','products'], ['scripts/master-code-corrections-tests.ts']],
  ['M-06', 'Item master', /item|variant|design|stock|barcode|label/i, 'More', '/more/products', 'ItemMasterV2.tsx', ['/api/workspace/item-master'], ['products','inventory_units'], ['scripts/design-fidelity-browser-tests.cjs']],
  ['X-01', 'More navigation and administration', /.*/, 'More', '/more', 'More.tsx', [], [], ['scripts/design-fidelity-browser-tests.cjs']],
];
const superseded = {
  '2188:18979': '2188:30573', '2251:396': '2268:237',
  '2252:5602': '2230:788', '2252:5715': '2230:815', '2252:5828': '2230:842',
  '2252:5941': '2230:873', '2252:6054': '2230:900', '2252:6167': '2230:923', '2252:6280': '2230:943',
};
const matrix = [];
for (const screen of registry.screens) {
  const prior = found.get(screen.id);
  const group = groups.find(g => g[3] === screen.module && g[2].test(screen.name));
  assert(group, screen.id);
  const [finding, workflow, , , route, file, apis, records, tests] = group;
  const component = `components/threadflo/${file}`;
  await access(new URL(component, root));
  matrix.push({ finding, module: screen.module, workflow, nodeId: screen.id,
    canonicalNodeId: superseded[screen.id] || screen.id, name: screen.name, kind: screen.kind,
    route, component, apiCandidates: apis, records, expectedState: screen.name,
    actions: screen.links.map(link => ({label: link.label, destinations: link.reactions.flatMap(r => r.destinations).map(d => ({nodeId:d.id,name:d.name}))})),
    implementation: prior?.status === 'missing_workflow' ? 'Not implemented' : 'Partially implemented',
    missingFunctionality: prior?.notes || 'State-specific implementation and recovery require inspection.',
    visualDiscrepancies: 'Not yet compared in this completion pass; no parity assertion.',
    testCandidates: tests, blockers: [], acceptance: 'Not accepted', evidence: [],
    mappingConfidence: 'Workflow-level candidate; route/component/API must be traced for this individual state before acceptance.',
  });
}
const latest = [
 ['2268:237','Sales','Restored filter bottom sheet','/sales','sales/CatalogueFilters.tsx'],
 ['2268:229','More','Minimal Settings','/more/settings','Admin.tsx'],
 ['2251:296','Sales','Sell','/sales','sales/SalesCatalogue.tsx'],
 ['2251:496','Sales','Orders','/sales/orders','sales/SalesOrders.tsx'],
 ['2188:30573','Purchase','Unfinished purchases','/purchase','purchase-entry/PurchaseHome.tsx'],
 ['2251:197','Production','Receive none selected','/production','production/ProductionWorkspace.tsx'],
 ['2251:230','Production','Receive one selected','/production','production/ProductionWorkspace.tsx'],
 ['2252:8389','Production','Receive alternate issue','/production','production/ProductionWorkspace.tsx'],
 ['2251:263','Production','Receive multiple selected','/production','production/ProductionWorkspace.tsx'],
 ['2252:10635','Production','Multi-issue editor','/production','production/MultiIssueReceive.tsx'],
 ['2252:10721','Production','Multi-issue review','/production','production/MultiIssueReceive.tsx'],
 ['2252:10759','Production','Multi-issue result','/production','production/MultiIssueReceive.tsx'],
];
for(const [nodeId,module,name,route,file] of latest) if(!matrix.some(s=>s.nodeId===nodeId)) matrix.push({
 finding:'X-02',module,workflow:name,nodeId,canonicalNodeId:nodeId,name,kind:'app_state',route,
 component:`components/threadflo/${file}`,implementation:'Implemented, unverified',
 apiCandidates:[],records:[],expectedState:name,actions:[],
 missingFunctionality:'Connected production acceptance and full state coverage remain open.',
 visualDiscrepancies:'Prior targeted comparison is recorded separately; no full-system parity claim.',
 testCandidates:['scripts/design-fidelity-browser-tests.cjs'],blockers:[],
 mappingConfidence:'Prior targeted implementation; trace this revision independently for full acceptance.',
 acceptance:'Not accepted', evidence:['docs/implementation/2026-11-19/design-fidelity/README.md'],
 notes:'Prior targeted fixture acceptance is retained; full connected completion gates remain.',
});
// Individually traced operational states, not a workflow-name heuristic.
for(const screen of matrix.filter(s=>['2188:22961','2188:23211','2188:23148','2188:23232','2188:23281','2188:24921','2188:25780','2188:25880','2188:25914'].includes(s.nodeId))){
 Object.assign(screen,{
  finding:'S-01',workflow:'A-SO-01 actual item matching and partial invoicing',
  route:'/sales/orders?id=:order',component:'components/threadflo/sales/OrderFulfilment.tsx',
  apiCandidates:['/api/sales/orders','/api/sales/orders/matches','/api/sales/catalogue','/api/sales/pieces','/api/sales/visits'],
  records:['sales_orders','sales_order_revisions','sales_order_item_matches','sales_order_invoice_links','sales_order_invoice_lines','sales_visits','inventory_units'],
  implementation:'Partially implemented',acceptance:'Not accepted',
  testCandidates:['scripts/sales-order-fulfilment-tests.ts','scripts/sales-order-api-tests.ts','scripts/sales-order-fulfilment-browser-tests.cjs'],
  mappingConfidence:'Individually inspected Figma context and traced to actual order route/local state; wider lifecycle remains partial.',
  missingFunctionality:'Source advance ledger, full linked Production/sourcing progress, customization media, approved actions entry and all lifecycle variants remain open.',
  visualDiscrepancies:'Targeted 390×844 comparison recorded in completion/VISUAL_COMPARISONS.md; no full parity claim.',
  evidence:['docs/implementation/2026-11-19/completion/README.md','docs/implementation/2026-11-19/completion/VISUAL_COMPARISONS.md'],
  blockers:['User rejected overflow entry; awaiting redesigned visible Order actions entry. Original editor logic is retained without adding that control.'],
 });
}
const actionsState=matrix.find(s=>s.nodeId==='2188:25572');
if(actionsState)Object.assign(actionsState,{implementation:'Not implemented',acceptance:'Not accepted',blockers:['Await user redesign of Order actions entry; no overflow control is authorised.'],missingFunctionality:'Approved full actions screen is not implemented; original editor/cancellation logic remains available at a technical destination only.'});
assert.equal(registry.screens.length, 631);
const output = { baseline:'8a84da0cf467e9940937805f78420a1aab0f3da0',
 source:'docs/implementation/2026-11-17/Threadflo_Screen_Registry.json',
 warning:'Working reconciliation, not a completed full-node audit. No heuristic mapping is an acceptance claim. Existing 27 finding IDs remain in CORRECTION_MATRIX.md; this registry adds every prior state and current overrides.',
 statuses:['Not implemented','Partially implemented','Implemented, unverified','Functionally accepted','Visually accepted','Complete'],screens:matrix };
const part=process.argv.find(arg=>arg.startsWith('--part='));
if(part) process.stdout.write(matrix.slice(Number(part.split('=')[1])*50,(Number(part.split('=')[1])+1)*50).map(row=>JSON.stringify(row)).join('\n'));
else if(process.argv.includes('--json')) process.stdout.write(JSON.stringify(output,null,2)+'\n');
else console.log({originalFrames:631,inventoryEntries:matrix.length,complete:matrix.filter(s=>s.implementation==='Complete').length});
