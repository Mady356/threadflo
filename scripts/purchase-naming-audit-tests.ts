import assert from 'node:assert/strict';
import {mapPurchaseItems} from '../lib/threadflo/purchase-matching';
import {purchasePostFailure} from '../lib/threadflo/purchase-post-errors';
import {itemBusinessCode, purchaseProduct, validNamingRule, type ItemNamingRule} from '../lib/threadflo/item-naming';
import type {VoucherDocument} from '../lib/threadflo/voucher-config';

const rule: ItemNamingRule = {version:2,fields:['design','who','product','colour'],separator:'-',supplierLabels:{supplier:'Shop supplier'},productLabels:{lehenga:'Lehenga'},colourLabels:{aubergine:'Aubergine'}};
assert(validNamingRule(rule));
assert.equal(itemBusinessCode(rule,{who:'Shop supplier',product:'Lehenga',design:'LD-91',colour:''}),'LD-91-Shop supplier-Lehenga');
assert.equal(purchaseProduct(rule,'','Embroidered Lehenga LD-91'),'lehenga');
const doc: VoucherDocument = {id:'draft',form:'pe',h:{item_identity_version:3},lines:[{id:'line',pid:'',name:'New design',code:'',supplierCode:'LD-91',category:'lehenga'}],history:[],conf:{}};
const inaccessibleLegacyCatalogue = new Proxy({} as Parameters<typeof mapPurchaseItems>[1], {get(){throw Error('Retail must not read the legacy naming catalogue');}});
mapPurchaseItems(doc,inaccessibleLegacyCatalogue);
assert.equal(doc.lines[0].code,'','New retail codes wait for the authoritative preview instead of receiving SAT/serial defaults.');
Object.assign(doc.lines[0],{pid:'saved-product',code:'EXISTING-SAT-CODE',purchaseMatch:'exact'});
const original=structuredClone(doc);mapPurchaseItems(doc,inaccessibleLegacyCatalogue);assert.deepEqual(doc,original,'Existing codes and exact identities are preserved.');
for(const [message,code] of [['business_code_in_use','business_code_in_use'],['supplier_identity_changed_review_again','supplier_identity_changed'],['mapping_changed_review_again','design_changed'],['item_unit_changed_review_again','design_changed'],['ambiguous_design_requires_review','design_review_required'],['operation_payload_changed','purchase_payload_changed'],['physical_receipt_required','receipt_confirmation_required']] as const){assert.equal(purchasePostFailure({code:'P0001',message},3).code,code);}
assert.equal(purchasePostFailure({code:'42883',message:'function unavailable'},3).status,503);
assert.equal(purchasePostFailure({message:'same_article_selection_conflict'},3).code,'same_article_selection_conflict');
assert.match(purchasePostFailure({message:'same_article_selection_conflict'},3).message,/Add colours as variants/);
assert.match(purchasePostFailure({code:'42883',message:'function unavailable'},3).message,/076–078/);
assert.doesNotMatch(purchasePostFailure({code:'42883',message:'function unavailable'},2).message,/076–078/);
assert.equal(purchasePostFailure({message:'product_supplier_mismatch'},3).status,403);
assert.doesNotMatch(purchasePostFailure({message:'private supplier name: confidential'},3).message,/confidential/);
console.log('PASS purchase naming: business labels/order, optional colour, no retail legacy fallback, immutable existing codes, actionable collision/mapping/receipt/access/update errors and private-error redaction.');
