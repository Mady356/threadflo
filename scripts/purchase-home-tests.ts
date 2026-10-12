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
 assert(home.indexOf('<PurchaseItemSearch')<home.indexOf('<div className="ph-start-actions"'));
 for(const source of ['photo','document','manual'])assert(home.includes(`newPurchaseHref('${source}')`));
 assert(home.includes('if(navigating.current)return'));
 assert(home.includes('/api/purchase-invoices/worklist'));assert(items.includes('/api/purchase-invoices/items'));
 assert(!items.includes('newPurchaseHref'));assert(items.includes('/products/'));
 assert(!home.includes('/api/capture/invoices/start'));assert(!home.includes("action:'retry'"));
 assert(!home.includes('No matching purchases.'));assert(!home.includes('Search purchases'));assert(!home.includes('Select drafts'));
 assert(home.includes('No received purchases yet.'));assert(home.includes('Couldn’t load purchases.'));
 const route=await readFile('app/api/purchase-invoices/items/route.ts','utf8');
 assert(route.includes("eq('business_group_id',actor.businessGroupId)"));assert(route.includes("eq('current_entity_id',entity)"));assert(route.includes('assertCaptureAccess'));assert(route.includes('limit(20)'));
 console.log('PASS Purchase home: compact structure, item lookup only, purchase list search and bulk select hidden, scoped bounded catalogue, honest OCR states, distinct empty/error states and navigation tap guard.');
}
void main();
