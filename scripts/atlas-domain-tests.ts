import assert from "node:assert/strict";
import test from "node:test";
import inventory from "../docs/implementation/2026-11-27-v3/parity/figma-inventory.json";
import { atlas, childrenOf, frameTitles, ROOT_ID, trail } from "../lib/living-map/atlas";
import { cards, itemGoal } from "../lib/living-map/directory-items";
import { GRAPH_NODES, getNode, memberIds, validateGraph } from "../lib/living-map/graph";

test("each graph node has a single path, an outcome, evidence and a next step", () => {
  assert.deepEqual(validateGraph(), []);
  assert.deepEqual(new Set(Object.keys(atlas)), new Set(GRAPH_NODES.map(node => node.id)));
  assert.deepEqual(childrenOf(ROOT_ID), Object.keys(cards));
  assert.equal(childrenOf(ROOT_ID).filter(id => id.startsWith("module:")).length, 10);
  assert.deepEqual(memberIds(ROOT_ID), [ROOT_ID]);
  for (const node of GRAPH_NODES) {
    const entry = atlas[node.id];
    const path = trail(node.id);
    assert.equal(path[0], ROOT_ID);
    assert.equal(path.at(-1), node.id);
    assert.equal(path.length, new Set(path).size);
    assert.equal(entry.parent, path.at(-2) ?? null);
    if (entry.parent) assert.ok(childrenOf(entry.parent).includes(node.id));
    assert.ok(entry.name && entry.overview && entry.goal && entry.proof && entry.next, node.id);
    assert.ok(entry.sources.length > 0);
    assert.ok(entry.criteria.length > 0, node.id);
    for (const link of entry.sources) assert.ok(link.label && new URL(link.href).protocol === "https:");
    assert.equal(itemGoal(node), entry.proposed ? null : entry.goal, node.id);
  }
  assert.deepEqual(trail("__proto__"), []);
  assert.deepEqual(childrenOf("constructor"), []);
});

test("a purchase return is independently scoped, with nested invoice and receiving steps", () => {
  const purchase = "module:purchase", returns = "workflow:purchase.return";
  const example = "step:purchase.return-two-locations";
  assert.deepEqual(trail(example), [ROOT_ID, purchase, returns, example]);
  assert.equal(childrenOf(returns).length, 5);
  assert.deepEqual(memberIds(example), [example]);
  assert.deepEqual(trail("step:purchase.partial-receipt"), [ROOT_ID, purchase, "workflow:purchase.inward", "step:purchase.partial-receipt"]);
  assert.deepEqual(trail("step:invoice.review"), [ROOT_ID, purchase, "workflow:purchase.invoice-capture", "step:invoice.review"]);
  assert.ok(childrenOf(purchase).includes("entity:purchase"));
  assert.ok(childrenOf(purchase).includes("workflow:purchase.review"));
  assert.ok(!childrenOf(purchase).includes("workflow:sales.orders"));
  assert.ok(!childrenOf(purchase).includes("workflow:production.orders"));
  const children = childrenOf(returns);
  children.pop();
  assert.equal(childrenOf(returns).length, 5);
});

test("supplier orders are proposals with no implied code, score or design", () => {
  const orders = "workflow:purchase.orders";
  assert.equal(childrenOf(orders).length, 2);
  for (const id of [orders, ...childrenOf(orders), "agent:storefront-conversion"]) {
    const node = getNode(id)!;
    assert.equal(node.status, "proposed");
    assert.equal(itemGoal(node), null);
    assert.ok(atlas[id].goal);
    assert.deepEqual(node.evidence.code, []);
    assert.deepEqual(atlas[id].families, []);
    assert.deepEqual(atlas[id].frames, []);
  }
  const proposal = getNode(orders)!;
  const invalid = { ...proposal, evidence: { code: ["unrelated.ts"] } };
  assert.ok(validateGraph([invalid], []).some(problem => problem.code === "proposal_claims_implementation"));
});

test("curated design labels and links correspond exactly to the approved inventory", () => {
  const labels = new Map(inventory.map(frame => [frame.node, frame.state.replace(/^APPROVED · /, "")]));
  const curated = new Set(Object.values(atlas).flatMap(entry => entry.frames));
  assert.deepEqual(curated, new Set(Object.keys(frameTitles)));
  for (const id of curated) {
    assert.ok(labels.has(id), id);
    assert.equal(frameTitles[id], labels.get(id));
  }
  assert.equal(frameTitles["2873:92844"], "Review return · two locations");
  assert.deepEqual(atlas["step:purchase.return-two-locations"].frames, ["2873:92803", "2873:92844", "2873:92370"]);
});

test("the original directory goals stay compatible with pinned approvals", () => {
  for (const [id, [label]] of Object.entries(cards)) {
    const node = getNode(id)!;
    if (node.kind === "module") {
      assert.equal(itemGoal(node), id === "module:production"
        ? "Track every piece from issue to receipt and reconcile its movement." : label + ".");
    }
  }
  const model = getNode("model:visual-matching")!;
  assert.equal(itemGoal({ ...model, summary: "Revised goal" }), "Revised goal");
});
