import assert from "node:assert/strict";
import test from "node:test";
import inventory from "../docs/implementation/2026-11-27-v3/parity/figma-inventory.json";
import { atlas, childrenOf, frameTitles, ROOT_ID, trail } from "../lib/living-map/atlas";
import { cards, itemGoal } from "../lib/living-map/directory-items";
import { GRAPH_NODES, getNode, memberIds, validateGraph } from "../lib/living-map/graph";
import { JOURNEYS, journeyByComponent, journeyParents, journeyReferences } from "../lib/living-map/journeys";
import { journeyEvidence } from "../lib/living-map/journey-evidence";

// Preserved from the second HQ. Saved notes and ratings will be imported by these ids.
const adopted = ["technology:models", "technology:sync", "technology:agents", "intelligence:external", "intelligence:competitors",
  "intelligence:geography", "intelligence:signals", "intelligence:communications", "intelligence:decisions", "intelligence:reorder",
  "intelligence:assortment", "intelligence:categories"];
const outside = ["integration:tally", "integration:shopify", "integration:razorpay", "integration:whatsapp",
  "integration:meta-ads", "integration:shiprocket", "integration:delhivery"];
// Proposed until their pull requests merge. Their code is planned, never evidence.
const openAgents: Record<string, number> = {
  "agent:listing-studio": 152, "agent:gst-compliance": 155, "agent:festive-planner": 154, "agent:karigar-planner": 154,
  "agent:wholesale-catalogue": 153, "agent:buyer-followup": 153, "agent:returns-insight": 156, "agent:costing-pricing": 156,
  "agent:merchant-onboarding": 157, "agent:connection-health": 142, "agent:books-posting": 142, "agent:export-format": 143,
  "agent:mapping-linking": 143, "agent:handoff-worker": 147, "agent:brain-keeper": 147, "technology:agent-network": 159,
};

test("each graph node has a single path, an outcome, evidence and a next step", () => {
  assert.deepEqual(validateGraph(), []);
  assert.deepEqual(new Set(Object.keys(atlas)), new Set(GRAPH_NODES.map(node => node.id)));
  assert.deepEqual(childrenOf(ROOT_ID), [...Object.keys(cards), "module:more", "technology:sync", "technology:agents", "technology:models"]);
  assert.equal(childrenOf(ROOT_ID).filter(id => id.startsWith("module:")).length, 11);
  assert.deepEqual(memberIds(ROOT_ID), [ROOT_ID]);
  for (const node of GRAPH_NODES) {
    const entry = atlas[node.id];
    const path = trail(node.id);
    assert.equal(path[0], ROOT_ID);
    assert.equal(path.at(-1), node.id);
    assert.equal(path.length, new Set(path).size);
    assert.equal(entry.parent, path.at(-2) ?? null);
    if (entry.parent) assert.ok(childrenOf(entry.parent).includes(node.id));
    assert.ok(entry.name && entry.overview && entry.proof && entry.next, node.id);
    assert.ok(entry.sources.length > 0);
    // Only the outside systems lack a goal. Nobody but a founder may write one.
    if (outside.includes(node.id)) {
      assert.equal(entry.goal, null, node.id);
      assert.deepEqual(entry.criteria, [], node.id);
    } else assert.ok(entry.goal && entry.criteria.length > 0, node.id);
    for (const link of entry.sources) assert.ok(link.label && new URL(link.href).protocol === "https:");
    assert.equal(itemGoal(node), entry.proposed ? null : entry.goal, node.id);
  }
  assert.deepEqual(trail("__proto__"), []);
  assert.deepEqual(childrenOf("constructor"), []);
});

test("the second HQ's twelve items keep their ids, and new kinds obey the graph's rules", () => {
  assert.equal(GRAPH_NODES.length, 158);
  for (const id of adopted) {
    const node = getNode(id)!, entry = atlas[id], journey = journeyByComponent[id];
    assert.equal(node.kind, id.split(":")[0], id);
    assert.ok(journey && entry.goal === node.summary && journey.goal === entry.goal, id);
    assert.equal(journey.check, entry.next, id);
    // A pull request is the only evidence unless code is on this branch.
    assert.ok(node.reviews?.length, id);
    for (const n of node.reviews!) assert.ok(entry.sources.some(s => s.href.endsWith("/pull/" + n)), id);
    assert.match(entry.proof, /^Pull requests checked on 21 December 2026: #\d+ (draft|merged|open|closed)/, id);
    assert.ok(!entry.proof.includes("12 December"), id);
    assert.ok(node.status === "partial" || node.status === "proposed", id);
    assert.equal(Boolean(entry.proposed), node.evidence.code.length === 0, id);
  }
  // Competitor capture and the decision questions reached main through #136.
  assert.deepEqual(adopted.filter(id => getNode(id)!.status === "proposed"), []);
  for (const id of ["intelligence:competitors", "intelligence:decisions", "intelligence:reorder", "intelligence:assortment"]) {
    assert.ok(getNode(id)!.reviews!.includes(136), id);
    assert.match(atlas[id].proof, /#\d+ closed, on main through #136/, id);
    assert.equal(journeyByComponent[id].badge, "", id);
  }
  assert.equal(getNode("technology:sync")!.name, "Data sync");
  assert.equal(JOURNEYS.datasync.componentId, "technology:sync");
  assert.deepEqual(childrenOf("intelligence:external"), ["intelligence:competitors", "intelligence:geography", "intelligence:signals"]);
  assert.deepEqual(childrenOf("intelligence:decisions"), ["intelligence:reorder", "intelligence:assortment"]);
  assert.deepEqual(trail("intelligence:categories"), [ROOT_ID, "module:vision", "intelligence:categories"]);
  assert.ok(memberIds("module:intelligence").includes("intelligence:reorder"));
  assert.deepEqual(memberIds("technology:agents"), ["technology:agents"]);

  const node = getNode("intelligence:external")!, tech = getNode("technology:models")!;
  const problems = (nodes: typeof GRAPH_NODES, edges: Parameters<typeof validateGraph>[1]) => validateGraph(nodes, edges).map(p => p.code);
  assert.ok(problems([{ ...node, id: "intelligence:x" }], []).includes("orphan_node"));
  assert.ok(problems([{ ...node, kind: "technology" }], []).includes("kind_prefix_mismatch"));
  assert.ok(problems([{ ...node, id: "research:external" }], []).includes("bad_id"));
  assert.ok(problems([{ ...node, gap: undefined }], []).includes("missing_gap"));
  assert.ok(problems([{ ...node, evidence: { code: [] } }], []).includes("missing_code_evidence"));
  assert.ok(problems([{ ...node, reviews: [96, 96] }], []).includes("bad_review"));
  assert.ok(problems([{ ...getNode("workflow:purchase.orders")!, evidence: { code: ["lib/intelligence/ask.ts"] } }], []).includes("proposal_claims_implementation"));
  const planned = getNode("agent:listing-studio")!;
  assert.deepEqual(problems([planned], [{ from: planned.id, kind: "belongs_to", to: planned.id }]).filter(p => p === "bad_planned_code"), []);
  assert.ok(problems([{ ...planned, reviews: [] }], []).includes("bad_planned_code"));
  assert.ok(problems([{ ...planned, planned: [{ pr: 152, paths: [] }] }], []).includes("bad_planned_code"));
  assert.ok(problems([{ ...getNode("agent:customer-assistance")!, planned: [{ pr: 144, paths: ["lib/intelligence/product-evidence.ts"] }] }], []).includes("bad_planned_code"));
  // Shared technology has no owning module, and nothing may claim to belong to it.
  assert.deepEqual(problems([tech], []), []);
  assert.ok(problems([tech, node], [{ from: node.id, kind: "belongs_to", to: tech.id }]).includes("invalid_relationship"));
  assert.ok(problems([tech, getNode("entity:sale")!], [{ from: tech.id, kind: "writes_to", to: "entity:sale" }]).includes("invalid_relationship"));
});

test("open agent pull requests are proposed items whose code is planned, never evidence", () => {
  for (const [id, pr] of Object.entries(openAgents)) {
    const node = getNode(id)!, entry = atlas[id], journey = journeyByComponent[id];
    assert.equal(node.status, "proposed", id);
    assert.deepEqual(node.evidence, { code: [] }, id);
    assert.deepEqual(node.reviews, [pr], id);
    assert.deepEqual(node.planned?.map(plan => plan.pr), [pr], id);
    assert.ok(entry.proposed && journey && journey.badge === "Open PR", id);
    assert.ok(entry.sources.some(s => s.href.endsWith("/pull/" + pr + "/files")), id);
    assert.match(entry.proof, new RegExp("#" + pr + " (draft|open)"), id);
  }
  // Pull requests that extend agents with code on main stay planned on those agents.
  assert.deepEqual(getNode("agent:order-operations")!.planned?.map(p => p.pr), [137, 148, 158]);
  assert.deepEqual(getNode("agent:cash-reconciliation")!.planned?.map(p => p.pr), [137, 148, 158]);
  assert.deepEqual(getNode("agent:product-stock")!.planned?.map(p => p.pr), [137, 148]);
  assert.deepEqual(getNode("agent:customer-assistance")!.planned?.map(p => p.pr), [144]);
  assert.deepEqual(getNode("intelligence:competitors")!.planned?.map(p => p.pr), [151]);
  // The catch-all intelligence directory is never an agent's evidence.
  for (const id of ["agent:customer-assistance", "model:internal-intelligence"]) assert.ok(!getNode(id)!.evidence.code.includes("lib/intelligence"), id);
  // HQ agents on this branch are partial; the two on #147 are proposed.
  for (const id of ["agent:stack-librarian", "agent:release-steward", "agent:evaluation-steward", "agent:findings-triage"]) {
    assert.equal(getNode(id)!.status, "partial", id);
    assert.ok(getNode(id)!.reviews!.includes(161), id);
    assert.equal(trail(id)[1], "module:observability", id);
  }
});

test("outside systems are registered with what the repository holds and no invented goal", () => {
  for (const id of outside) {
    const node = getNode(id)!, entry = atlas[id], journey = journeyByComponent[id];
    assert.equal(node.kind, "integration", id);
    assert.equal(node.status, "partial", id);
    assert.ok(node.gap && node.evidence.code.length && node.evidence.specs?.length && node.evidence.tests?.length, id);
    assert.equal(journeyParents[journey.id], "integrations", id);
    assert.equal(journey.goal, null, id);
    assert.equal(journey.badge, "Goal needed", id);
    assert.equal(itemGoal(node), null, id);
    assert.equal(entry.connection, undefined, id);
    assert.equal(journeyEvidence[journey.id].score, undefined, id);
  }
  assert.deepEqual(atlas["integration:zoho-books"].connection, [["Staging check", "No test company configured"]]);
  assert.equal(JOURNEYS.whatsappapi.componentId, "integration:whatsapp");
  assert.notEqual(JOURNEYS.whatsapp.componentId, JOURNEYS.whatsappapi.componentId);
  assert.deepEqual(Object.values(JOURNEYS).filter(j => j.goal === null).map(j => j.componentId), outside);
});

test("a purchase return is independently scoped, with nested invoice and receiving steps", () => {
  const purchase = "module:purchase", returns = "workflow:purchase.return";
  const example = "step:purchase.return-two-locations";
  assert.deepEqual(trail(example), [ROOT_ID, purchase, returns, example]);
  assert.deepEqual(childrenOf(returns), [
    "step:purchase.return-source", "step:purchase.return-one", example, "step:purchase.return-unavailable",
    "step:purchase.return-credit", "step:purchase.return-pieces", "step:purchase.return-confirm",
  ]);
  assert.deepEqual(memberIds(example), [example]);
  assert.deepEqual(trail("step:purchase.partial-receipt"), [ROOT_ID, purchase, "workflow:purchase.inward", "step:purchase.partial-receipt"]);
  assert.deepEqual(trail("step:invoice.review"), [ROOT_ID, purchase, "workflow:purchase.invoice-capture", "step:invoice.review"]);
  assert.ok(childrenOf(purchase).includes("entity:purchase"));
  assert.ok(childrenOf(purchase).includes("workflow:purchase.review"));
  assert.ok(!childrenOf(purchase).includes("workflow:sales.orders"));
  assert.ok(!childrenOf(purchase).includes("workflow:production.orders"));
  const children = childrenOf(returns);
  children.pop();
  assert.equal(childrenOf(returns).length, 7);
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

test("the product map mirrors the merchant journeys and hides proposed supplier ordering", () => {
  const labels = (key: string) => JOURNEYS[key].kids.map(id => JOURNEYS[id].name);
  assert.deepEqual(labels("modules"), ["Purchase", "Production", "Sales", "More"]);
  assert.deepEqual(labels("purchase"), ["New purchase", "Purchase return"]);
  assert.deepEqual(labels("newpurchase"), ["Add an invoice", "Review items", "Receive stock", "Confirm purchase"]);
  assert.deepEqual(labels("production"), ["Jobs", "Production Orders", "Transfers", "Job Receive"]);
  assert.deepEqual(labels("sales"), ["Sell", "Sales Orders", "Returns & exchanges"]);
  assert.deepEqual(labels("more"), ["Records", "Masters", "Inventory & locations", "Connections"]);
  assert.deepEqual(labels("connections"), ["Accounting", "Accounting sync", "Bridge status"]);
  assert.deepEqual(labels("tech"), ["Invoice capture", "Barcode scanning", "AI models", "Data sync", "Agent coordination", "Monitoring & reliability", "Sign-in & permissions", "Smart capture", "Founder HQ"]);
  assert.deepEqual(labels("founderhq"), ["Stack Librarian", "Release Steward", "Evaluation Steward", "Findings Triage", "Handoff Worker", "Brain Keeper"]);
  assert.deepEqual(labels("models"), ["Visual intelligence", "Visual matching", "Garment attributes"]);
  assert.deepEqual(labels("datasync"), ["Connections", "Accounting sync", "Zoho Books", "Channel sync & variants", "Offline notes & reconnect"]);
  assert.deepEqual(labels("coordination"), ["Order Operations", "Customer Assistance", "Cash & Reconciliation", "Agent network"]);
  assert.deepEqual(labels("intelligence"), ["Internal intelligence", "External intelligence", "Visual intelligence", "Communication intelligence", "Decision intelligence"]);
  assert.deepEqual(labels("internal"), ["Ask", "Reports", "Insight evaluation"]);
  assert.deepEqual(labels("external"), ["Competitors", "Local demand", "Buyer questions & trends"]);
  assert.deepEqual(labels("vision"), ["Visual matching", "Garment attributes", "Cap categories"]);
  assert.deepEqual(labels("comms"), ["WhatsApp", "Customer Assistance"]);
  assert.deepEqual(labels("decisions"), ["Reordering", "Assortment & pricing"]);
  assert.deepEqual(labels("integrations"), ["Zoho Books", "Tally", "Shopify", "Razorpay", "WhatsApp", "Printers & labels", "Shop computer (Bridge)", "Meta Ads", "Shiprocket", "Delhivery"]);
  // A shortcut never becomes a second home.
  for (const [id, home] of [["vision", "intelligence"], ["zoho", "integrations"], ["help", "agents"], ["whatsapp", "agents"], ["sync", "connections"], ["stock", "agents"]])
    assert.equal(journeyParents[id], home, id);
  assert.equal(journeyParents.bridge, "integrations");
  assert.equal(journeyParents.vision, "intelligence");
  assert.equal(JOURNEYS.zoho.componentId, "integration:zoho-books");
  assert.equal(JOURNEYS.bridge.badge, "Unfinished");
  assert.equal(getNode(JOURNEYS.bridge.componentId)?.status, "partial");
  assert.equal(getNode(JOURNEYS.whatsapp.componentId)?.kind, "workflow");
  assert.equal(JOURNEYS.agents.kids.filter(id => getNode(JOURNEYS[id].componentId)?.kind === "agent").length, 19);
  assert.equal(JOURNEYS.agents.kids.filter(id => getNode(JOURNEYS[id].componentId)?.status === "proposed").length, 14);
  assert.equal(journeyByComponent["workflow:purchase.orders"], undefined);
  assert.ok(atlas["workflow:purchase.orders"].proposed);
});

test("every map entry has an unambiguous identity and a finite primary path independent of cross-links", () => {
  const roots = ["modules", "intelligence", "agents", "tech", "integrations"];
  assert.deepEqual(Object.keys(JOURNEYS).filter(id => !journeyParents[id]).sort(), [...roots].sort());
  assert.equal(JOURNEYS.intelligence.componentId, "module:intelligence");
  assert.equal(JOURNEYS.modules.componentId, ROOT_ID);
  assert.equal(JOURNEYS.__proto__, undefined);
  assert.equal(journeyParents.__proto__, undefined);
  assert.equal(journeyByComponent.__proto__, undefined);
  for (const entry of Object.values(JOURNEYS)) {
    const { id, componentId, kids, related } = entry;
    assert.ok(entry.name && entry.icon && entry.check, id);
    assert.ok(entry.goal || (entry.goal === null && outside.includes(componentId)), id);
    assert.ok(kids.concat(related).every(target => target !== id && JOURNEYS[target]), id);
    const seen = new Set<string>();
    let cursor = id;
    while (journeyParents[cursor]) {
      assert.ok(!seen.has(cursor), id);
      seen.add(cursor);
      const parent = journeyParents[cursor];
      assert.ok(JOURNEYS[parent].kids.includes(cursor), id);
      cursor = parent;
    }
    assert.ok(roots.includes(cursor), id);
    if (id === "agents" || id === "tech" || id === "integrations") assert.equal(componentId, "");
    else {
      assert.ok(atlas[componentId] && getNode(componentId), id);
      assert.equal(journeyByComponent[componentId], entry);
    }
  }
  assert.equal(JOURNEYS.invoice.componentId, "model:invoice-extraction");
  assert.equal(JOURNEYS.receive.componentId, "workflow:purchase.inward");
  assert.equal(JOURNEYS.match.componentId, "model:visual-matching");
  assert.deepEqual(JOURNEYS.scanner.kids, ["jobs", "cart", "pieces"]);
  assert.deepEqual(JOURNEYS.scanner.kids.map(id => journeyParents[id]), ["production", "sell", "supplierreturn"]);
  assert.deepEqual(memberIds(JOURNEYS.scanner.componentId), [JOURNEYS.scanner.componentId]);
  assert.ok(!memberIds("module:more").includes("module:inventory"));
  assert.ok(!memberIds("module:production").includes(JOURNEYS.scanner.componentId));
});

test("all journey evidence is sourced and ratings remain separate from registered goals", () => {
  assert.deepEqual(new Set(Object.keys(journeyEvidence)), new Set(Object.keys(JOURNEYS)));
  for (const journey of Object.values(JOURNEYS)) {
    const { id, componentId, frame } = journey;
    const evidence = journeyEvidence[id];
    assert.ok(evidence.observed.trim(), id);
    assert.ok(evidence.url.startsWith("https://github.com/Mady356/threadflo/"), id);
    if (evidence.score !== undefined) {
      assert.ok(Number.isInteger(evidence.score) && evidence.score >= 1 && evidence.score <= 5, id);
    }
    assert.ok(!("score" in journey));
    if (componentId) assert.ok(!("score" in atlas[componentId]));
    const links = journeyReferences(journey);
    assert.ok([1, 2, 3, 4, 6, 8].includes(journey.book), id);
    assert.ok(links.every(link => !link.href.includes("docs.google.com")), id);
    assert.ok(links.some(link => link.href.startsWith("https://github.com/Mady356/threadflo/")), id);
    if (!frame) continue;
    assert.ok(links.some(link => link.href.endsWith("?node-id=" + frame)), id);
    if (id === "scanner") {
      assert.equal(frame, "3022-2431");
      assert.deepEqual(atlas[componentId].frames, []);
    } else {
      assert.ok(atlas[componentId].frames.includes(frame.replace("-", ":")), id);
    }
  }
  const production = getNode(JOURNEYS.production.componentId)!;
  assert.notEqual(JOURNEYS.production.goal, itemGoal(production));
  assert.equal(itemGoal(production), "Track every piece from issue to receipt and reconcile its movement.");
});
