import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = (path: string) => readFileSync(path, 'utf8');
const review = source('components/threadflo/purchase-entry/PurchaseReview.tsx');
assert.match(review, /<code>\{line\.code/);
assert.match(review, /<p>\{line\.name\}<\/p>/);
assert.match(source('components/threadflo/purchase-entry/PurchaseCamera.tsx'), /line\.name \|\| String\(line\.supplierCode/);
const pdf = source('lib/threadflo/purchase-entry-pdf.ts');
// PDF rendering moved out of purchase-share. Keep the supplier's actual code
// distinct from the permanent business code in the current renderer.
assert.match(pdf, /Supplier code \$\{line\.supplierCode/);
assert.doesNotMatch(pdf, /Business code needed/);
const document = source('components/threadflo/PurchaseInvoiceDocument.tsx');
assert.match(document, /String\(\s*line\.supplierCode \|\| "Supplier code not provided"/);
assert.match(document, /Supplier code \$\{line\.supplierCode \|\| "Not recorded"/);
const provider = source('lib/server/vision-provider.ts');
assert.match(provider, /Read each printed item description/);
assert.doesNotMatch(provider, /Use null description when a supplier code identifies/);
const form = source('components/threadflo/VoucherForm.tsx');
assert.match(form, /src\.ready&&src\.branchesLoaded&&!src\.isSyntheticDemo/);
assert.match(source('lib/os-store.tsx'), /if \(data\.companyEntities\) setPurchaseBranchesLoaded\(true\)/);
console.log('Purchase display source regressions passed: review names, supplier invoice codes, branch-loading gate.');
