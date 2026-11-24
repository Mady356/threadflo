import fs from 'node:fs';
import assert from 'node:assert/strict';
const registry=JSON.parse(fs.readFileSync('docs/sales-v2/figma-registry.json','utf8'));
const frames=registry.sections.flatMap(section=>section.frames);
assert.equal(frames.length,396);assert.equal(new Set(frames.map(frame=>frame.id)).size,396);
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
console.log('PASS canonical 396-state registry: ten reviewer utilities excluded from merchant routes, no rejected V1, every representative implementation points to an existing test. Counts are traceability status, not visual parity:',counts);
