/**
 * Read-only preview of the colourway stock reassignment (migrations 20261211100000 and 20261212090000).
 *
 *   node --import tsx scripts/inventory/colourway-reassignment-preview.ts <database-url> [--group <business_group uuid>] [--json out.json]
 *
 * Safe on any database, before or after the migrations: one SELECT inside `begin transaction read only` that is rolled
 * back. It uses no function the migrations add, so it can run on production before they are applied.
 *
 * It applies the migration's rule: in-stock or damaged stock on a design that has active colourways moves to the one
 * colourway whose colour (and size, when given) matches. A blank colour, no match, or more than one match stays on the
 * design for review. Reserved stock and stock in production never move. Barcodes and unit ids never change.
 */
import { writeFileSync } from "node:fs";
import pg from "pg";

export type PreviewRow = {
  group_id: string; business: string; design_id: string; design: string; unit_id: string; barcode: string | null;
  status: string; location_id: string; quantity: number; cost_price: number; colour: string; size: string;
  outcome: "reassign" | "review: no colour" | "review: no matching colourway" | "review: matches more than one colourway" | "stays: reserved or in production";
  colourway_id: string | null; colourway: string | null;
};

const LABEL = (sql: string) => `lower(btrim(regexp_replace(coalesce(${sql}, ''), '\\s+', ' ', 'g')))`;

export const PREVIEW_SQL = `
with candidate as (
  select g.id as group_id, g.name as business, d.id as design_id, d.title as design,
         u.id as unit_id, u.barcode, u.status, u.location_id, u.quantity::float8 as quantity, coalesce(u.cost_price, 0)::float8 as cost_price,
         ${LABEL("u.metadata->>'pieceColour'")} as colour,
         ${LABEL("coalesce(u.metadata->>'pieceSize', u.metadata->>'size')")} as size,
         (u.metadata ? 'productionJob' or u.metadata ? 'reservation' or u.status = 'reserved') as held
  from inventory_units u
  join products d on d.id = u.product_id
  join business_groups g on g.id = d.business_group_id
  where ($1::uuid is null or g.id = $1::uuid)
    and u.status in ('in_stock', 'damaged', 'reserved') and u.quantity > 0
    and exists (select 1 from products c where c.parent_product_id = d.id and c.status <> 'archived')
),
matched as (
  select k.*,
    (select array_agg(c.id) from products c where c.parent_product_id = k.design_id and c.status <> 'archived'
       and ${LABEL("coalesce(nullif(c.metadata->>'colour', ''), c.color)")} = k.colour and ${LABEL("c.metadata->>'size'")} = k.size) as exact,
    (select array_agg(c.id) from products c where c.parent_product_id = k.design_id and c.status <> 'archived'
       and ${LABEL("coalesce(nullif(c.metadata->>'colour', ''), c.color)")} = k.colour and ${LABEL("c.metadata->>'size'")} = '') as open
  from candidate k
),
decided as (
  select m.*,
    case when m.held then 'stays: reserved or in production'
         when m.colour = '' then 'review: no colour'
         when coalesce(cardinality(m.exact), 0) = 1 then 'reassign'
         when coalesce(cardinality(m.exact), 0) = 0 and coalesce(cardinality(m.open), 0) = 1 then 'reassign'
         when coalesce(cardinality(m.exact), 0) + coalesce(cardinality(m.open), 0) = 0 then 'review: no matching colourway'
         else 'review: matches more than one colourway' end as outcome,
    case when not m.held and m.colour <> '' then
      case when coalesce(cardinality(m.exact), 0) = 1 then m.exact[1]
           when coalesce(cardinality(m.exact), 0) = 0 and coalesce(cardinality(m.open), 0) = 1 then m.open[1] end end as colourway_id
  from matched m
)
select d.group_id, d.business, d.design_id, d.design, d.unit_id, d.barcode, d.status, d.location_id, d.quantity, d.cost_price,
  d.colour, d.size, d.outcome, d.colourway_id, c.title as colourway
from decided d left join products c on c.id = d.colourway_id
order by d.business, d.design, d.outcome, d.colour, d.size, d.unit_id`;

/** Current on-hand quantity and value of every product the reassignment touches. */
const ON_HAND_SQL = `
select p.id, p.title, p.parent_product_id, coalesce(sum(u.quantity), 0)::float8 as qty, coalesce(sum(u.quantity * coalesce(u.cost_price, 0)), 0)::float8 as value
from products p left join inventory_units u on u.product_id = p.id and u.status in ('in_stock', 'damaged', 'reserved') and u.quantity > 0
where p.id = any($1::uuid[]) group by p.id`;

export async function preview(databaseUrl: string, group: string | null = null) {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query("begin transaction read only");
    const rows = (await client.query<PreviewRow>(PREVIEW_SQL, [group])).rows;
    const touched = [...new Set(rows.filter(r => r.outcome === "reassign").flatMap(r => [r.design_id, r.colourway_id!]))];
    const onHand = (await client.query(ON_HAND_SQL, [touched])).rows;
    await client.query("rollback");
    return summarise(rows, onHand);
  } finally {
    await client.end();
  }
}

function total(products: { quantityBefore: number; quantityAfter: number; valueBefore: number; valueAfter: number }[]) {
  const add = (k: "quantityBefore" | "quantityAfter" | "valueBefore" | "valueAfter") => Math.round(products.reduce((a, p) => a + p[k], 0) * 100) / 100;
  return { quantityBefore: add("quantityBefore"), quantityAfter: add("quantityAfter"), valueBefore: add("valueBefore"), valueAfter: add("valueAfter") };
}

function summarise(rows: PreviewRow[], onHand: { id: string; title: string; parent_product_id: string | null; qty: number; value: number }[]) {
  const move = rows.filter(r => r.outcome === "reassign");
  const review = rows.filter(r => r.outcome.startsWith("review:"));
  const sum = (list: PreviewRow[], f: (r: PreviewRow) => number) => Math.round(list.reduce((a, r) => a + f(r), 0) * 100) / 100;
  const businesses = [...new Map(rows.map(r => [r.group_id, r.business])).entries()].map(([groupId, business]) => {
    const mine = rows.filter(r => r.group_id === groupId);
    return {
      business, groupId,
      designs: new Set(mine.map(r => r.design_id)).size,
      variantsReceiving: new Set(mine.filter(r => r.colourway_id).map(r => r.colourway_id)).size,
      quantityToReassign: sum(mine.filter(r => r.outcome === "reassign"), r => r.quantity),
      quantityForReview: sum(mine.filter(r => r.outcome.startsWith("review:")), r => r.quantity),
      quantityLeftHeld: sum(mine.filter(r => r.outcome.startsWith("stays:")), r => r.quantity),
      valueToReassign: sum(mine.filter(r => r.outcome === "reassign"), r => r.quantity * r.cost_price),
    };
  });
  const products = onHand.map(p => {
    const outQty = sum(move.filter(r => r.design_id === p.id), r => r.quantity);
    const inQty = sum(move.filter(r => r.colourway_id === p.id), r => r.quantity);
    const outValue = sum(move.filter(r => r.design_id === p.id), r => r.quantity * r.cost_price);
    const inValue = sum(move.filter(r => r.colourway_id === p.id), r => r.quantity * r.cost_price);
    return {
      product: p.title, kind: p.parent_product_id ? "variant" : "design", id: p.id,
      quantityBefore: p.qty, quantityAfter: p.qty - outQty + inQty,
      valueBefore: Math.round(p.value * 100) / 100, valueAfter: Math.round((p.value - outValue + inValue) * 100) / 100,
    };
  }).sort((a, b) => a.product.localeCompare(b.product));
  return {
    businesses,
    products,
    review: review.map(r => ({ business: r.business, design: r.design, reason: r.outcome.slice(8), colour: r.colour || null, size: r.size || null, status: r.status, quantity: r.quantity, barcode: r.barcode, unitId: r.unit_id })),
    totals: {
      rowsToReassign: move.length, quantityToReassign: sum(move, r => r.quantity),
      rowsForReview: review.length, quantityForReview: sum(review, r => r.quantity),
      barcodedPiecesKeepingTheirBarcode: move.filter(r => r.barcode?.startsWith("UF-")).length,
      valueToReassign: sum(move, r => r.quantity * r.cost_price),
      ...total(products),
    },
    moves: move.map(r => ({ unitId: r.unit_id, barcode: r.barcode, from: r.design, to: r.colourway, quantity: r.quantity })),
  };
}

async function main() {
  const [url, ...rest] = process.argv.slice(2);
  if (!url) throw new Error("usage: colourway-reassignment-preview.ts <database-url> [--group <uuid>] [--json out.json]");
  const flag = (name: string) => { const i = rest.indexOf(name); return i >= 0 ? rest[i + 1] : null; };
  const result = await preview(url, flag("--group"));
  console.log("== Affected businesses"); console.table(result.businesses);
  console.log("== Quantity and value per design and variant, before and after (value = cost price x quantity)"); console.table(result.products);
  console.log("== Records needing review (they stay on the design until a person assigns them)"); console.table(result.review);
  console.log("== Totals"); console.table([result.totals]);
  const out = flag("--json");
  if (out) writeFileSync(out, JSON.stringify(result, null, 2) + "\n");
}

if (process.argv[1]?.endsWith("colourway-reassignment-preview.ts")) main().catch(error => { console.error(error.message); process.exitCode = 1; });
