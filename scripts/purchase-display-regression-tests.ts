import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = (path: string) => readFileSync(path, 'utf8');
const review = source('components/threadflo/purchase-entry/PurchaseReview.tsx');
assert.match(review, /<code>\{line\.code/);
assert.match(review, /<p>\{line\.name\}<\/p>/);
assert.match(source('components/threadflo/purchase-entry/PurchaseCamera.tsx'), /line\.name \|\| String\(line\.supplierCode/);
const pdf = source('lib/threadflo/purchase-share.ts');
assert.match(pdf, /Supplier code: \$\{item\.supplierCode/);
assert.doesNotMatch(pdf, /Business code needed/);
assert.match(source('components/threadflo/PurchaseInvoiceDocument.tsx'), /<strong>\{String\(line\.supplierCode/);
const provider = source('lib/server/vision-provider.ts');
assert.match(provider, /Read each printed item description/);
assert.doesNotMatch(provider, /Use null description when a supplier code identifies/);
const form = source('components/threadflo/VoucherForm.tsx');
assert.match(form, /src\.ready&&src\.branchesLoaded&&!src\.isSyntheticDemo/);
assert.match(source('lib/os-store.tsx'), /if \(data\.companyEntities\) setPurchaseBranchesLoaded\(true\)/);
console.log('Purchase display source regressions passed: review names, supplier invoice codes, branch-loading gate.');
