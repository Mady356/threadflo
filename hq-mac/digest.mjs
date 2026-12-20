// The plan digest HQ and this Mac must agree on. See docs/architecture/hq-shared-worker.md
// ("The plan digest"). Hash spec and plan exactly as parsed from the server's JSON text:
// never rebuild, sort or normalise either object, because key order is part of the digest.
import {createHash} from 'node:crypto';
export const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
export const canonical=(spec,plan)=>JSON.stringify({spec,plan});
export const planDigest=(spec,plan)=>createHash('sha256').update(canonical(spec,plan),'utf8').digest('hex');
