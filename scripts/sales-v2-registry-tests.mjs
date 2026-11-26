import fs from 'node:fs';
import assert from 'node:assert/strict';
const registry=JSON.parse(fs.readFileSync('docs/sales-v2/figma-registry.json','utf8'));
const frames=registry.sections.flatMap(section=>section.frames);
const advanceSource=JSON.parse(fs.readFileSync('docs/sales-v2/manage-advance-source.json','utf8'));
const historical=frames.filter(frame=>!frame.sourceExtension),advance=frames.filter(frame=>frame.sourceExtension==='manage-advance-2026-11-24');
assert.equal(historical.length,396,'Preserve the original396-frame native inventory');
assert.equal(historical.filter(frame=>!frame.reviewerOnly).length,386,'Preserve the original386 merchant references');
assert.equal(advance.length,29,'Latest explicit owner approval appends29 Manage advance merchant states');
assert.deepEqual(advance.map(frame=>frame.id),advanceSource.frames.map(frame=>frame.node),'Exact approved native nodes, not inferred new screens');
assert(advance.every(frame=>!frame.reviewerOnly&&frame.status==='unverified'&&frame.sourceApproval),'New approval is not implementation/acceptance');
assert.equal(frames.length,425);assert.equal(new Set(frames.map(frame=>frame.id)).size,425);
assert.equal(frames.filter(frame=>frame.reviewerOnly).length,10);
for(const frame of frames){
 assert(!frame.id.startsWith('2503:'),'Rejected Return V1 is not canonical');
 assert(registry.statusVocabulary.includes(frame.status));
 if(frame.reviewerOnly){assert.equal(frame.route,null);assert.equal(frame.component,null);assert.equal(frame.api,null);assert.match(frame.verificationScope,/Registry exclusion only/);}
 else if(frame.status==='verified')assert.fail('No merchant frame may be claimed fully verified by this inventory test');
 if(frame.test)for(const file of frame.test.split(';').map(value=>value.trim()))assert(fs.existsSync(file),`Missing actual named test ${file}`);
 if(frame.status==='implemented-deviates')assert(frame.test&&frame.evidence&&frame.verificationScope,'Representative evidence must be explicit');
}
const counts=Object.fromEntries(registry.statusVocabulary.map(status=>[status,frames.filter(frame=>frame.status===status).length]));
console.log('PASS canonical registry: historical396/386 preserved plus29 explicit owner-approved Manage advance frames =425total/415merchant; ten reviewer utilities excluded, no rejected V1. Historical/current statuses are traceability, not visual parity:',counts);
