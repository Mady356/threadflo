import assert from "node:assert/strict";
import { productionDetailReturnPath } from "../lib/production/detail-navigation";
import type { ProductionOrder } from "../lib/production/orders";
const source = "source-a",
  entity = "store-a",
  order = { sourceOrderId: source, sourceAllocations: [] };
for (const path of [
  `/sales/orders?id=${source}`,
  `/sales/orders/fulfilment?id=${source}&entity=${entity}`,
  "/more/production/source/order/po-1",
])
  assert.equal(productionDetailReturnPath(path, order, entity), path);
for (const path of [
  "https://evil.invalid/",
  "//evil.invalid/",
  "/\\evil.invalid/",
  `/sales/orders?id=foreign`,
  `/sales/orders?id=${source}&entity=foreign`,
  `/sales/orders?id=${source}&id=foreign`,
  `/sales/orders?id=${source}&entity=${entity}&entity=${entity}`,
  `/sales/orders?id=${source}&actions=1`,
  `/sales/orders?id=${source}#actions`,
  `/sales/services?id=${source}`,
  "javascript:alert(1)",
  "/more/production/source/order/po-1?next=/x",
  "/more/production/source/order/po-1/../../users",
  "/more/users",
  "",
])
  assert.equal(productionDetailReturnPath(path, order, entity), null, path);
assert.equal(
  productionDetailReturnPath(
    "/sales/orders?id=",
    { sourceOrderId: "" },
    entity,
  ),
  null,
);
assert.equal(
  productionDetailReturnPath(
    "/sales/orders?id=source-b",
    {
      sourceAllocations: [
        {
          orderId: "source-b",
          lineId: "line-b",
          revision: 1,
          itemId: "item-b",
          quantity: 2,
          reference: "SO-B",
          customer: { id: "customer-b", name: "Fictional customer" },
        },
      ],
    } satisfies Pick<ProductionOrder, "sourceOrderId" | "sourceAllocations">,
    entity,
  ),
  "/sales/orders?id=source-b",
);
console.log(
  "PASS C01 Back: source-bound Sales details/fulfilment only; foreign source/store, duplicate IDs, external/escaped redirects, hidden action/query and hash rejected.",
);
