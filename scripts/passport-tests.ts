import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import fixture from '../lib/smart-capture/contracts/examples/saree.partial-profile.json';
import {validateProfile,acceptedProjection} from '../lib/smart-capture/validation';
import {applyPassportReview,type PassportReview} from '../lib/server/passport-review';
import {passportDetails,detailKey,stockBuckets} from '../lib/passport/shared';
import {stableJSON} from '../lib/smart-capture/views';
export function passportFixture(){
 const p=structuredClone(fixture);p.profile_id='40000000-0000-4000-8000-000000000007';p.subject.organisation_id='40000000-0000-4000-8000-000000000002';p.subject.item_id='40000000-0000-4000-8000-000000000006';p.subject.variant_id=p.subject.item_id;
 const colour=p.observations[0];p.observations.push({...colour,observation_id:'floral',attribute_key:'pattern.family',value:['floral']} as typeof colour);
 return validateProfile(p);
}
const p=passportFixture(),target={component_id:'saree',region_id:'body'},key=detailKey(target,'pattern.family');
const body:PassportReview={operationId:randomUUID(),revision:p.revision,edits:[{action:'accept',target,attribute:'pattern.family',observationId:'floral'}]};
assert.equal(passportDetails(p).selected.has(key),false);
const saved=applyPassportReview(p,body,'reviewer','2026-10-02T10:00:00Z').document;
assert.deepEqual(passportDetails(saved).selected.get(key)?.value,['floral']);
assert.equal(applyPassportReview(saved,body,'reviewer','2026-10-02T11:00:00Z').replay,true);
assert.throws(()=>applyPassportReview(saved,{...body,edits:[{...body.edits[0],action:'reject'}]},'reviewer','2026-10-02T11:00:00Z'),/identity/);
assert.throws(()=>applyPassportReview(saved,{...body,operationId:randomUUID()},'reviewer','2026-10-02T11:00:00Z'),/changed/);
const cleared=applyPassportReview(saved,{operationId:randomUUID(),revision:saved.revision,edits:[{action:'clear',target,attribute:'pattern.family'}]},'reviewer','2026-10-02T12:00:00Z').document;
assert.equal(passportDetails(cleared).selected.has(key),false);assert.equal(passportDetails(cleared).suggestions.has(key),false);
assert.equal(acceptedProjection(cleared).has(key),false);
const colour=applyPassportReview(p,{operationId:randomUUID(),revision:p.revision,edits:[{action:'set',target,attribute:'colour.primary',value:'red'},{action:'set',target:{component_id:'saree',region_id:'border_1'},attribute:'colour.primary',value:'gold_tone'}]},'reviewer','2026-10-02T12:00:00Z').document;
assert.equal(colour.revision,p.revision+1);assert.equal(stableJSON(colour.assets),stableJSON(p.assets));assert.equal(stableJSON(colour.subject),stableJSON(p.subject));
assert.throws(()=>applyPassportReview(p,{...body,edits:[{...body.edits[0],target:{...target,region_id:'border_1'}}]},'reviewer','2026-10-02T12:00:00Z'),/another field/);
const rejected=applyPassportReview(p,{...body,edits:[{...body.edits[0],action:'reject'}]},'reviewer','2026-10-02T12:00:00Z').document;assert.equal(passportDetails(rejected).suggestions.has(key),false);
assert.deepEqual(stockBuckets([{quantity:10,status:'in_stock',location_id:'store'},{quantity:1,status:'reserved',location_id:'store'},{quantity:1,status:'in_stock',location_id:'store',metadata:{condition:'held'}},{quantity:5,status:'in_production',location_id:'worker'}]),{onHand:12,available:10,reserved:1,held:1,overlap:0,unavailable:0,additive:true});
const overlap=stockBuckets([{quantity:2,status:'reserved',location_id:'store',metadata:{condition:'held'}}]);assert.equal(overlap.onHand,2);assert.equal(overlap.available,0);assert.equal(overlap.overlap,2);assert.equal(overlap.additive,false);
// Late analysis remains a proposal; sibling/lot inputs are never mutated.
const sibling=passportFixture();sibling.subject.variant_id='40000000-0000-4000-8000-000000000099';
const lot=passportFixture();lot.subject.scope='lot';lot.subject.lot_id='lot-other';
const untouched=stableJSON([sibling,lot]);
const delayed=structuredClone(saved);delayed.observations.push({...delayed.observations.find(o=>o.observation_id==='floral')!,observation_id:'later-geometric',value:['geometric'],created_at:'2026-10-02T13:00:00Z'});
assert.deepEqual(passportDetails(delayed).selected.get(key)?.value,['floral']);
assert.deepEqual(passportDetails(delayed).suggestions.get(key)?.value,['geometric']);
assert.equal(stableJSON([sibling,lot]),untouched);
console.log('PASS passport projection, review/clear/reject separation, atomic colour batch, original/identity retention, retry replay, stale revision rejection and overlapping stock buckets.');
