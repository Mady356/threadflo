import assert from 'node:assert/strict';
import { draftPostingKey, draftProvenance } from '../lib/vision/draft-review';
import { invoiceFixture } from './fixtures/invoice';
import { downloadFiles, type VisionContext, type StoredDocument } from '../lib/server/vision-storage';

async function main() {
  const corrected = structuredClone(invoiceFixture);
  corrected.items[0].quantity = 12;
  const history = draftProvenance(corrected, invoiceFixture);
  assert.equal(history['items.0.quantity'].source, 'user_corrected');
  assert.equal(history['items.0.quantity'].original_value, invoiceFixture.items[0].quantity);
  assert.equal(history['items.0.quantity'].source_page, 1);
  assert.equal(history['invoice.invoice_number'].source, 'extracted');
  const uncertain = structuredClone(invoiceFixture);
  uncertain.items[0].confidence = .4;
  assert.equal(draftProvenance(uncertain, uncertain)['items.0.rate'].source, 'uncertain');
  assert.equal(draftPostingKey('same-draft'), draftPostingKey('same-draft'));
  assert.notEqual(draftPostingKey('first'), draftPostingKey('second'));

  const paths: string[] = [];
  const filters: Array<[string, string]> = [];
  let processedPath = 'business/tenant-a/processed.jpg';
  const query = {
    select: () => query,
    eq: (key: string, value: string) => { filters.push([key, value]); return query; },
    then: (resolve: (value: unknown) => unknown) => Promise.resolve(resolve({ data: [{ page_index: 1, object_path: processedPath, mime_type: 'image/jpeg' }], error: null })),
  };
  const ctx = { businessId: 'tenant-a', db: { from: () => query, storage: { from: () => ({ download: async (path: string) => {
    paths.push(path); return { data: new Blob(['page']), error: null };
  } }) } } } as unknown as VisionContext;
  const doc = { id: 'doc-a', kind: 'purchase_invoice', files: [0, 1].map(i => ({ path: `business/tenant-a/original-${i}.png`, name: `${i}.png`, mime: 'image/png', size: 4, hash: `${i}` })), page_count: 2 } as StoredDocument;
  const pages = await downloadFiles(ctx, doc, true);
  assert.deepEqual(paths, ['business/tenant-a/original-0.png', processedPath]);
  assert.equal(pages[1].mime, 'image/jpeg');
  assert(filters.some(([key, value]) => key === 'business_id' && value === 'tenant-a'));
  paths.length = 0;
  await downloadFiles(ctx, doc);
  assert.deepEqual(paths, doc.files.map(file => file.path));
  processedPath = 'business/tenant-b/private.jpg';
  await assert.rejects(downloadFiles(ctx, doc, true), /not found/);
  console.log('Draft provenance, stable posting keys, page ordering, processed/original selection and tenant path checks passed.');
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
