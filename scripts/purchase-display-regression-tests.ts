import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = (path: string) => readFileSync(path, 'utf8');
const review = source('components/threadflo/purchase-entry/PurchaseEntry.tsx');
assert.match(review, /posted \? String\(item\.supplierCode/);
assert.match(review, /item\.name \|\| String\(item\.supplierCode/);
assert.match(source('components/threadflo/purchase-entry/PurchaseCamera.tsx'), /line\.name \|\| String\(line\.supplierCode/);
const pdf = source('lib/threadflo/purchase-share.ts');
assert.match(pdf, /item\.supplierCode \|\| "Supplier code not provided"/);
assert.doesNotMatch(pdf, /Business code needed/);
assert.match(source('components/threadflo/PurchaseInvoiceDocument.tsx'), /<strong>\{String\(line\.supplierCode/);
const provider = source('lib/server/vision-provider.ts');
assert.match(provider, /Read each printed item description/);
assert.doesNotMatch(provider, /Use null description when a supplier code identifies/);
const form = source('components/threadflo/VoucherForm.tsx');
assert.match(form, /s\.operationalHydrated&&s\.purchaseBranchesLoaded&&!s\.isSyntheticDemo/);
assert.match(source('lib/os-store.tsx'), /if \(data\.companyEntities\) setPurchaseBranchesLoaded\(true\)/);
console.log('Purchase display source regressions passed: review names, supplier invoice codes, branch-loading gate.');
