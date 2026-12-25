import assert from 'node:assert/strict';
import { purchasesForItemCode } from '../lib/server/purchase-item-origins';
import { searchPurchaseWorklist } from '../lib/server/purchase-home-search';
import type { OperationalActor } from '../lib/server/operational/authz';

// DEC-022: scanning an item in a purchase return narrows the original invoices; the person still chooses one.
const actor = { businessId: 'business', businessGroupId: 'group', userId: 'actor', role: 'owner', isDemo: false } as OperationalActor;
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [INV_11, INV_12, COLOUR, OTHER_STORE, OTHER_BUSINESS, UNRELATED] = [11, 12, 13, 14, 15, 16].map(id);
type Row = Record<string, any>;

const entry = (purchase: string, group = 'group', store = 'store') => ({ id: purchase, business_group_id: group, company_entity_id: store });
const line = (purchase: string, product: string, group?: string, store?: string) =>
  ({ purchase_entry_id: purchase, product_id: product, purchase_entries: entry(purchase, group, store) });
const unit = (barcode: string, product: string, purchase: string | null, store = 'store') =>
  ({ barcode, product_id: product, company_entity_id: store, metadata: { purchaseId: purchase } });
const receipt = (purchase: string, supplier: string, bill: string, business = 'business', store = 'store', stage = 'received') => ({
  business_id: business, stage, purchase_id: purchase, draft_id: purchase, received_at: '2026-12-20',
  document: { id: purchase, h: { supplier_name: supplier, bill_no: bill, vchr: '', company_entity_id: store }, lines: [{ code: 'CAP-7' }] },
});
const tables: Record<string, Row[]> = {
  products: [
    { id: 'cap', business_group_id: 'group', internal_code: 'CAP-7', metadata: { supplier_item_code: 'MILL-7' } },
    { id: 'design', business_group_id: 'group', internal_code: 'TRAIL', metadata: {} },
    { id: 'olive', business_group_id: 'group', internal_code: 'TRAIL-OLV', metadata: {} },
    { id: 'private-cap', business_group_id: 'other-group', internal_code: 'CAP-7', metadata: {} },
    { id: 'other', business_group_id: 'group', internal_code: 'CAP-70', metadata: {} },
  ],
  item_colour_code_aliases: [{ business_id: 'business', product_id: 'olive', code: 'OLD-OLIVE' }, { business_id: 'other-business', product_id: 'private-cap', code: 'OLD-OLIVE' }],
  purchase_item_code_map: [{ business_id: 'business', product_id: 'cap', supplier_item_code: 'SHM/7' }],
  purchase_line_items: [
    line(INV_11, 'cap'), line(INV_12, 'cap'), line(COLOUR, 'design'), line(UNRELATED, 'other'),
    line(OTHER_STORE, 'cap', 'group', 'other-store'), line(OTHER_BUSINESS, 'private-cap', 'other-group', 'store'),
  ],
  // The colourway holds the stock; its purchase line above stays on the design.
  inventory_units: [
    unit('UF-1', 'cap', INV_11), unit('UF-2', 'cap', INV_12), unit('UF-3', 'olive', COLOUR), unit('LEGACY', 'cap', null), unit('UF-ab12', 'cap', INV_12),
    unit('UF-9', 'cap', OTHER_STORE, 'other-store'), unit('BAD', 'other', 'not-an-id),stage.eq.draft'),
  ],
  purchase_invoice_receipts: [
    receipt(INV_11, 'Shyam Mills', 'INV-11'), receipt(INV_12, 'Shyam Mills', 'INV-12'), receipt(COLOUR, 'Trail Co', 'T-1'),
    receipt(UNRELATED, 'Someone Else', 'X-1'), receipt(OTHER_STORE, 'Shyam Mills', 'S-2', 'business', 'other-store'),
    receipt(OTHER_BUSINESS, 'Private', 'P-1', 'other-business'),
  ],
  voucher_drafts: [], purchase_draft_discards: [],
};
const read = (row: Row, path: string): any => {
  const [head, ...rest] = path.split(/->>?|\./);
  return rest.reduce((value: any, key) => value?.[key], row[head]);
};
const like = (value: unknown, pattern: string) => String(value ?? '').toLowerCase().includes(pattern.replace(/%/g, '').toLowerCase());
let queried: string[] = [];
function client(failing?: string) {
  return { from(table: string) {
    queried.push(table);
    const tests: Array<(row: Row) => boolean> = [];
    let projection = '', from = 0, to = Infinity;
    const query: any = {
      select(value: string) { projection = value; return query; },
      eq(path: string, value: unknown) { tests.push(row => read(row, path) === value); return query; },
      in(path: string, values: unknown[]) { tests.push(row => values.includes(read(row, path))); return query; },
      not(path: string, _is: string, _null: null) { tests.push(row => read(row, path) != null); return query; },
      or(filter: string) {
        const parts = filter.split(/,(?![^(]*\))/);
        tests.push(row => parts.some(part => {
          const ids = part.match(/^purchase_id\.in\.\((.*)\)$/);
          if (ids) return ids[1].split(',').includes(row.purchase_id);
          const match = part.match(/^(.*?)\.ilike\.(.*)$/);
          assert(match, `unexpected filter ${part}`);
          return like(read(row, match[1]), match[2]);
        }));
        return query;
      },
      order() { return query; }, limit(n: number) { to = n - 1; return query; }, range(a: number, b: number) { from = a; to = b; return query; },
      then(resolve: (value: unknown) => unknown) {
        const alias = projection.match(/purchase:(metadata->>purchaseId)/);
        const data = (tables[table] || []).filter(row => tests.every(test => test(row))).slice(from, to + 1)
          .map(row => alias ? { ...row, purchase: read(row, alias[1]) } : row);
        return Promise.resolve(failing === table ? { data: null, error: { message: 'down' } } : { data, error: null }).then(resolve);
      },
    };
    return query;
  } } as unknown as Parameters<typeof purchasesForItemCode>[0];
}
const origins = async (code: string) => (await purchasesForItemCode(client(), actor, 'store', code)).sort();
const search = async (query: string, stage = 'received') => (await searchPurchaseWorklist(client(), actor, 'store', stage, query, 0)) as any;

async function main() {
  assert.deepEqual(await origins('CAP-7'), [INV_11, INV_12], 'a shared item code offers both invoices, never another store or business');
  assert.deepEqual(await origins(' cap-7 '), [INV_11, INV_12], 'typed codes ignore case and stray spaces');
  assert.deepEqual(await origins('MILL-7'), [INV_11, INV_12], 'supplier item code');
  assert.deepEqual(await origins('SHM/7'), [INV_11, INV_12], 'supplier code recorded against the item');
  assert.deepEqual(await origins('UF-2'), [INV_12], 'a piece label finds only the invoice that piece came from');
  for (const typed of ['UF-ab12', 'UF-AB12', 'uf-ab12']) assert.deepEqual(await origins(typed), [INV_12], 'piece labels match in any case');
  assert.deepEqual(await origins('LEGACY'), [INV_11, INV_12], 'a piece without a recorded purchase falls back to its item');
  assert.deepEqual(await origins('TRAIL-OLV'), [COLOUR], 'a colourway is found through its stock, although the line is on the design');
  assert.deepEqual(await origins('OLD-OLIVE'), [COLOUR], 'an earlier colour code still works');
  assert.deepEqual(await origins('UF-9'), [], 'a piece in another store is not disclosed');
  assert.deepEqual(await origins('CAP'), [], 'item codes match exactly, so CAP does not list every cap');
  assert.deepEqual(await origins('BAD'), [], 'free-text stock metadata never reaches the filter');
  assert.deepEqual(await origins('a"b\\c'), []);

  const shared = await search('CAP-7');
  assert.deepEqual(shared.receipts.map((r: Row) => r.purchase_id).sort(), [INV_11, INV_12]);
  assert(shared.receipts.every((r: Row) => r.matched_item === true && r.document.lines.length === 0), 'the row says why it matched and stays lightweight');
  const invoice = await search('INV-11');
  assert.deepEqual(invoice.receipts.map((r: Row) => r.purchase_id), [INV_11], 'invoice search is unchanged');
  assert.equal(invoice.receipts[0].matched_item, undefined);
  assert.equal((await search('Shyam')).receipts.length, 2, 'supplier search is unchanged');
  assert.equal((await search('nothing-here')).receipts.length, 0);

  queried = [];
  await search('CAP-7', 'draft');
  assert(!queried.includes('products') && !queried.includes('inventory_units'), 'draft search does no item lookup');
  await assert.rejects(purchasesForItemCode(client('products'), actor, 'store', 'CAP-7'), /Item lookup unavailable/, 'a failed lookup is never shown as no match');
  await assert.rejects(purchasesForItemCode(client('purchase_line_items'), actor, 'store', 'CAP-7'), /Item lookup unavailable/);
  console.log('PASS purchase item search: shared, supplier, piece and colourway codes find their invoices; store and business scope, exact match, failures and draft search');
}
void main();
