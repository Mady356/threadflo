import assert from 'node:assert/strict';
import {discardBranch} from '../lib/threadflo/discard-branch';
const branch='40000000-0000-4000-8000-000000000004',other='40000000-0000-4000-8000-000000000005';
const key=`threadflo:draft:v1:business:user:${branch}:pe:draft`;
assert.equal(discardBranch(undefined,key),branch);
assert.equal(discardBranch('legacy-placeholder',key),branch);
// A valid but revoked/foreign header is never replaced to bypass its access check.
assert.equal(discardBranch(other,key),other);
assert.equal(discardBranch('', 'threadflo:draft:v1:business:user:legacy:pe:draft'),null);
assert.equal(discardBranch('', `other:draft:v1:business:user:${branch}`),null);
console.log('PASS discard branch recovery from scoped key, valid-header precedence and branchless legacy detection.');
