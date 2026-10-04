import assert from 'node:assert/strict';
import {nextPurchasePhotoIndex} from '../lib/threadflo/purchase-photo-sequence';
assert.equal(nextPurchasePhotoIndex([]),-1);
const lines=[{photo:'saved-photo'}, {}, {photoUploadId:'pending-local-upload'}, {}];
assert.equal(nextPurchasePhotoIndex(lines),1);
assert.equal(nextPurchasePhotoIndex(lines,1),3);
assert.equal(nextPurchasePhotoIndex(lines,3),-1);
assert.equal(nextPurchasePhotoIndex([{photo:'saved'}]),-1);
console.log('PASS photo sequence skips saved and locally queued photos and ends after last invoice line.');
