import assert from "node:assert/strict";
import {
  projectPlanWork,
  planWorkLabel,
  filterPlanOrders,
} from "../lib/production/plan-work-state";
import type { ProductionOrder } from "../lib/production/orders";
const plan: ProductionOrder = {
  id: "actual-plan",
  entity: "actual-entity",
  reference: "PRD-actual",
  name: "Actual immutable plan",
  workType: "Stitching",
  due: "",
  revision: 1,
  status: "planned",
  items: [],
};
const original = JSON.stringify(plan),
  job = (status: string, orderId = plan.id) => ({
    workspace: { status, orderGroups: [{ orderId }] },
  });
assert.equal(planWorkLabel(plan), "Work status unavailable");
assert.equal(planWorkLabel(projectPlanWork([plan], [], true)[0]), "Planned");
assert.equal(
  planWorkLabel(projectPlanWork([plan], [job("active")], true)[0]),
  "In progress",
);
assert.equal(
  planWorkLabel(projectPlanWork([plan], [job("completed")], true)[0]),
  "Work issued",
);
assert.equal(
  planWorkLabel(
    projectPlanWork(
      [plan],
      [job("draft"), job("discarded"), job("active", "foreign-plan")],
      true,
    )[0],
  ),
  "Planned",
);
assert.equal(
  planWorkLabel(projectPlanWork([plan], [], false)[0]),
  "Work status unavailable",
);
assert.equal(
  planWorkLabel(projectPlanWork([plan], [job("completed")], false)[0]),
  "Work status unavailable",
);
assert.equal(
  planWorkLabel(projectPlanWork([plan], [job("active")], false)[0]),
  "In progress",
  "An actually seen active issue is evidence even when absence elsewhere cannot be proven",
);
for (const malformed of [
  null,
  {},
  { workspace: null },
  { workspace: { status: "active", orderGroups: [null] } },
])
  assert.equal(
    planWorkLabel(projectPlanWork([plan], [malformed], true)[0]),
    "Work status unavailable",
  );
assert.equal(planWorkLabel({ ...plan, status: "closed" }), "Closed");
assert.equal(JSON.stringify(plan), original);
assert.equal(
  filterPlanOrders([plan, { ...plan, id: "closed", status: "closed" }], "")
    .length,
  1,
);
assert.equal(
  filterPlanOrders(
    [plan, { ...plan, id: "closed", status: "closed" }],
    "",
    true,
  )[0].id,
  "closed",
);
assert.equal(
  filterPlanOrders(
    [{ ...plan, sourceReference: "SO-actual-77" }],
    "so-actual-77",
  ).length,
  1,
);
assert.equal(filterPlanOrders([plan], "no match").length, 0);
console.log(
  "PASS actual plan work read: only observed active issue implies In progress, complete scoped absence implies Planned, incomplete/malformed history unavailable, discarded drafts ignored, original document unchanged.",
);
