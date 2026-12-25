import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {invoiceProgressLabel,purchaseMatches} from '../lib/threadflo/purchase-home';
assert.equal(invoiceProgressLabel({status:'processing'}).label,'Reading invoice…');
assert.equal(invoiceProgressLabel({status:'queued'}).busy,true);
for(const status of ['failed','cancelled','completed','stale','unavailable'])assert.equal(invoiceProgressLabel({status}).busy,false);
assert.equal(invoiceProgressLabel({status:'failed'}).label,'Failed / Retry');
assert.equal(invoiceProgressLabel({status:'completed'}).label,'Needs review');
assert(purchaseMatches({supplier_name:'Kanchi',bill_no:'KW/883'},'draft-1','kw/883'));
assert(!purchaseMatches({supplier_name:'Kanchi'},'draft-1','unknown'));
async function main(){
 const home=await readFile('components/threadflo/purchase-entry/PurchaseHome.tsx','utf8'),items=await readFile('components/threadflo/purchase-entry/PurchaseItemSearch.tsx','utf8');
 assert(!home.includes('Photograph the invoice'));assert(!home.includes('Create a new purchase or continue a draft.'));
 // Consolidated2387:557/596: unfinished drafts, one photo-first start and
 // inline original-Purchase selection. Upload/manual fallbacks live in capture.
 assert(!home.includes('<PurchaseItemSearch'));
 // Purchase home keeps its placeholder. More's records view (2572:8959) and the return picker (DEC-022) also search items.
assert(home.includes('placeholder={recordsOnly||returnPicker?"Search supplier, invoice or item code":"Search supplier or invoice"}'));
 assert(home.includes("newPurchaseHref('photo')"));
 assert(home.includes("returnPicker?'Choose original purchase':'Purchases'"));
 assert(home.includes("returnPicker?r.stage!=='draft':r.stage==='draft'"));
 assert(home.includes("setReturnId(returnId===r.id?'':r.id)"));
 assert(home.includes('disabled={!rows.some(row=>row.id===returnId)||loading||Boolean(opening)}'));
 assert(home.includes('/purchase/purchase-returns?mode=return&purchase='));
 assert(home.includes("router.replace('/more/purchases')"));
 assert(home.includes('if(navigating.current)return'));
 assert(home.includes('/api/purchase-invoices/worklist'));assert(items.includes('/api/purchase-invoices/items'));
 assert(!items.includes('newPurchaseHref'));assert(items.includes('/products/'));
 assert(!home.includes('/api/capture/invoices/start'));assert(!home.includes("action:'retry'"));
 assert.equal(home.split('Search supplier, invoice or item code').length,2,'Search supplier, invoice or item code only in the More records and return branches, not on Purchase home');assert(!home.includes('Select drafts'));
 assert(home.includes('No recorded purchases yet'));assert(home.includes('No recorded purchases found'));
 assert(home.includes('No purchases found'));assert(home.includes('No purchases yet'));
 assert(home.includes('Couldn’t load purchases.'));
 const route=await readFile('app/api/purchase-invoices/items/route.ts','utf8');
 assert(route.includes("eq('business_group_id',actor.businessGroupId)"));assert(route.includes("eq('current_entity_id',entity)"));assert(route.includes('assertCaptureAccess'));assert(route.includes('limit(20)'));
 console.log('PASS approved Purchase home: unfinished drafts, supplier/invoice search, one photo-first start, explicit single-source returns, canonical More records, scoped bounded catalogue, honest OCR states, empty/error states and navigation tap guard. Browser actions are verified separately.');
}
void main();
