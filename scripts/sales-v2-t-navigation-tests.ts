import assert from "node:assert/strict";
import {
  serviceWorkRows,
  readServiceWorkPage,
} from "../lib/threadflo/sales-service-worklist";
import type { SalesOrder } from "../lib/threadflo/sales-order";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const entity = id(1),
  order = {
    id: id(2),
    customer: { id: id(3), name: "Meera Shah" },
    reference: "SO-2071",
  } as SalesOrder;
const source = {
  id: id(4),
  order_id: order.id,
  company_entity_id: entity,
  customer_id: order.customer.id,
  garment: "blouse",
  stage: "with_karigar",
};
const rows = serviceWorkRows([order], [source], entity);
assert.equal(rows[0].id, source.id);
assert.equal(rows[0].reference, "SO-2071");
assert.equal(rows[0].stage, "with_karigar");
assert.deepEqual(
  serviceWorkRows([order], [], entity),
  [],
  "A custom order is not custody evidence",
);
assert.deepEqual(
  serviceWorkRows([order], [{ ...source, stage: "handed_over" }], entity),
  [],
);
for (const patch of [
  { company_entity_id: id(5) },
  { customer_id: id(5) },
  { garment: "" },
  { stage: "guessed" },
])
  assert.throws(() =>
    serviceWorkRows([order], [{ ...source, ...patch }], entity),
  );
assert.throws(() => serviceWorkRows([order], [source, source], entity));
assert.deepEqual(
  readServiceWorkPage({ version: 1, entity, items: rows, next: null }, entity)
    .rows,
  rows,
);
assert.deepEqual(
  readServiceWorkPage({ version: 1, entity, items: [], next: 40 }, entity),
  { rows: [], next: 40 },
  "An empty bounded page must retain continuation",
);
for (const packet of [
  { version: 1, entity: id(5), items: rows, next: null },
  { version: 1, entity, items: [null], next: null },
  { version: 1, entity, items: rows, next: -1 },
  { version: 1, entity, items: [...rows, ...rows], next: null },
])
  assert.throws(() => readServiceWorkPage(packet, entity));
console.log(
  "PASS actual custody/order scope, no inferred customer property, malformed-source failure and empty-page continuation",
);
assert.throws(()=>readServiceWorkPage({version:1,entity,items:rows,next:40},entity,40),'Repeated cursor fails closed');
assert.throws(()=>readServiceWorkPage({version:1,entity,items:[...rows,{...rows[0],id:id(99)}],next:null},entity),'Two custody IDs cannot represent the same original service order');
