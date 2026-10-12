import assert from 'node:assert/strict';
import { newVoucher } from '../lib/threadflo/data';
import { hasPurchaseContent, photoReturnIndex } from '../lib/threadflo/purchase-journey';

const blank = newVoucher({companyEntities:[],locations:[],activeEntityId:'branch',activeUser:{id:'operator'}},'pe');
assert.equal(hasPurchaseContent(blank),false,'Defaults do not create drafts');
blank.source='manual';blank.h.source_method='Add photo';blank.h.purchase_manual_entry=true;blank.h.purchase_supplier_state='new';
assert.equal(hasPurchaseContent(blank),false,'Opening manual entry does not create a draft');
for(const key of ['purchase_user_edited','purchase_invoice_upload','supplier_name','bill_no']) {
  const doc=structuredClone(blank);doc.h[key]='value';
  assert.equal(hasPurchaseContent(doc),true,`${key} starts a draft`);
}
assert.equal(hasPurchaseContent({...blank,lines:[{id:'line',pid:'',name:'New item',code:''}]}),true);
assert.equal(photoReturnIndex(3,undefined),3,'First correction remembers interrupted item');
assert.equal(photoReturnIndex(0,3),3,'Further corrections preserve the original cursor');
console.log('PASS Purchase draft-start and photo-return rules');
