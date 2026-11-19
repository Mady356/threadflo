import assert from 'node:assert/strict';
import {lastScreenKey,resumableScreen} from '../lib/threadflo/last-screen';

assert.notEqual(lastScreenKey('employee-a','shop'),lastScreenKey('employee-b','shop'));
assert.notEqual(lastScreenKey('employee-a','shop'),lastScreenKey('employee-a','other-shop'));
for(const path of ['', '/', '//evil.invalid/sales','https://evil.invalid/sales','/login','/auth/recovery','/api/production/workspace','/print/production/123','/more/unavailable'])assert.equal(resumableScreen(path),null,path);
assert.equal(resumableScreen('/production?section=transfer&entity=branch-1'),'/production?entity=branch-1&section=transfer');
assert.equal(resumableScreen('/purchase/purchase-entry?source=photo&auto=1&token=secret#start'),'/purchase/purchase-entry');
assert.equal(resumableScreen('/sales?query=customer-name&visit=saved-visit'),'/sales?visit=saved-visit');
assert.equal(resumableScreen('/production?job=saved-job&entity=branch-1'),'/production?entity=branch-1&job=saved-job');
console.log('Last screen: employee/business isolation, internal destinations and action/secret stripping passed.');
