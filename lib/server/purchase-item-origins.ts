import { AuthError } from './auth';
import type { OperationalActor } from './operational/authz';
import type { createSupabaseAdminClient } from '@/lib/supabase/admin';

type Db = ReturnType<typeof createSupabaseAdminClient>;
const PRODUCT_CODES = ['sku', 'barcode', 'internal_code', 'metadata->>business_product_code', 'metadata->>supplier_item_code'];
const MAX_PURCHASES = 100;
const unavailable = () => new AuthError('Item lookup unavailable. Search by supplier or invoice instead.', 503);

/** Purchases named by a piece's own barcode, and the items behind any other exact code. `pieces`: the items of those pieces. */
async function matchCode(db: Db, actor: OperationalActor, entity: string, input: string) {
  const purchases = new Set<string>(), items = new Set<string>(), pieceItems = new Set<string>(), code = input.trim();
  // Quotes and backslashes cannot be sent safely inside an `in` filter, and no item code uses them.
  if (!code || code.length > 160 || /["\\]/.test(code)) return { purchases, items, pieceItems };
  // Threadflo's own piece labels are 'UF-' and a lowercase id, so neither all-upper nor all-lower input would match one.
  const codes = [...new Set([code, code.toUpperCase(), code.toLowerCase(), code.toLowerCase().replace(/^uf-/, 'UF-')])];
  const [pieces, aliases, mapped, ...products] = await Promise.all([
    db.from('inventory_units').select('product_id,purchase:metadata->>purchaseId').eq('company_entity_id', entity).in('barcode', codes).limit(100),
    db.from('item_colour_code_aliases').select('product_id').eq('business_id', actor.businessId).in('code', codes).limit(100),
    db.from('purchase_item_code_map').select('product_id').eq('business_id', actor.businessId)
      .in('supplier_item_code', codes).limit(100),
    ...PRODUCT_CODES.map(field => db.from('products').select('id').eq('business_group_id', actor.businessGroupId).in(field, codes).limit(100)),
  ]);
  if ([pieces, aliases, mapped, ...products].some(result => result.error)) throw unavailable();
  for (const piece of (pieces.data || []) as Array<{ product_id: string | null; purchase: string | null }>) {
    if (piece.product_id) pieceItems.add(piece.product_id);
    if (piece.purchase) purchases.add(piece.purchase);
    else if (piece.product_id) items.add(piece.product_id);
  }
  for (const row of [...aliases.data || [], ...mapped.data || []] as Array<{ product_id: string | null }>)
    if (row.product_id) items.add(row.product_id);
  for (const result of products) for (const row of (result.data || []) as unknown as Array<{ id: string }>) items.add(row.id);
  return { purchases, items, pieceItems };
}

/** The items behind an exact item or piece code, for a screen that lists items and not purchases. */
export async function itemsForCode(db: Db, actor: OperationalActor, entity: string, input: string) {
  const { items, pieceItems } = await matchCode(db, actor, entity, input);
  return [...new Set([...items, ...pieceItems])].slice(0, 100);
}

/**
 * Purchases in this store that brought in the item behind an exact item or piece code.
 *
 * A piece barcode belongs to one purchase, so it resolves to that purchase only. An item code resolves to every
 * purchase of that item, and the person chooses. A colourway's stock is held on the colourway while its purchase
 * line stays on the design, so the stock's own purchase link is read as well as the purchase lines.
 */
export async function purchasesForItemCode(db: Db, actor: OperationalActor, entity: string, input: string): Promise<string[]> {
  const { purchases, items } = await matchCode(db, actor, entity, input);
  if (items.size) {
    const ids = [...items].slice(0, 100);
    const [lines, stock] = await Promise.all([
      db.from('purchase_line_items').select('purchase_entry_id,purchase_entries!inner(id)').in('product_id', ids)
        .eq('purchase_entries.business_group_id', actor.businessGroupId).eq('purchase_entries.company_entity_id', entity)
        .order('created_at', { ascending: false }).limit(500),
      db.from('inventory_units').select('purchase:metadata->>purchaseId').eq('company_entity_id', entity).in('product_id', ids)
        .not('metadata->>purchaseId', 'is', null).order('created_at', { ascending: false }).limit(1000),
    ]);
    if (lines.error || stock.error) throw unavailable();
    for (const row of (lines.data || []) as unknown as Array<{ purchase_entry_id: string }>) purchases.add(row.purchase_entry_id);
    for (const row of (stock.data || []) as Array<{ purchase: string | null }>) if (row.purchase) purchases.add(row.purchase);
  }
  // Stock metadata is free text. Only real ids may reach the worklist filter.
  return [...purchases].filter(id => /^[0-9a-f-]{36}$/i.test(id)).slice(0, MAX_PURCHASES);
}
