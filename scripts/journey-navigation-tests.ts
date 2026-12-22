import assert from "node:assert/strict";
import test from "node:test";
import { JOURNEYS, journeyParents } from "../lib/living-map/journeys";
import { backToMap, dependencies, detailUrl, directories, directoryFor, directoryKeys, directoryUrl, journeyState, mapUrl, partLabel, pathFor, todayUrl, workUrl, logisticsUrl } from "../app/internal/control-room/map/journey-model";

function params(url: string) { return new URL(url, "https://test.invalid").searchParams; }

test("each journey can be restored from its own URL and details return to the correct branch", () => {
  for (const entry of Object.values(JOURNEYS)) {
    const query = params(mapUrl(entry));
    const selection = journeyState(query.get("directory"), query.get("branch"));
    if (!journeyParents[entry.id]) {
      assert.equal(selection.group, entry.id);
      continue;
    }
    if (entry.kids.length) {
      assert.equal(selection.focus.id, entry.id);
      assert.ok(selection.parent.kids.includes(entry.id));
      assert.equal(pathFor(entry.id).at(-2), selection.parent.id);
    } else assert.equal(query.get("component"), entry.componentId);
    const link = params(detailUrl(entry));
    assert.equal(link.get("component"), entry.componentId);
    assert.equal(link.get("explore"), "1");
    // An item directly under a part is its own branch, even with nothing inside it.
    const own = entry.kids.length > 0 || !journeyParents[journeyParents[entry.id]];
    const selected = journeyState(null, entry.id);
    assert.equal(selected.focus.id, own ? entry.id : journeyParents[entry.id]);
    assert.equal(selected.group, directoryFor(entry.id));
    const back = params(backToMap(entry.componentId));
    const branch = journeyState(back.get("directory"), back.get("branch"));
    assert.equal(branch.focus.id, own ? entry.id : journeyParents[entry.id]);
  }
});

test("agent and technology links lead to the actual journey, with no duplicate component", () => {
  assert.equal(directoryFor("whatsapp"), "agents");
  assert.equal(directoryFor("scanner"), "tech");
  assert.equal(directoryFor("vision"), "intelligence");
  assert.equal(directoryFor("ask"), "intelligence");
  assert.equal(directoryFor("monitoring"), "tech");
  assert.equal(directoryFor("bridge"), "integrations");
  // Accounting sync is Threadflo's own work. The outside systems it reaches stay in Integrations.
  assert.equal(directoryFor("sync"), "modules");
  assert.deepEqual(pathFor("sync"), ["modules", "more", "connections", "sync"]);
  for (const id of ["tally", "shopify", "razorpay", "whatsappapi"]) assert.deepEqual(pathFor(id), ["integrations", id]);
  for (const id of ["models", "datasync", "coordination"]) assert.deepEqual(pathFor(id), ["tech", id]);
  assert.deepEqual(pathFor("signals"), ["intelligence", "external", "signals"]);
  assert.deepEqual(pathFor("reorder"), ["intelligence", "decisions", "reorder"]);
  assert.deepEqual(pathFor("categories"), ["intelligence", "vision", "categories"]);
  assert.equal(directoryFor("jobs"), "modules");
  assert.ok(JOURNEYS.scanner.kids.includes("jobs"));
  assert.deepEqual(pathFor("receive"), ["modules", "purchase", "newpurchase", "receive"]);
  assert.deepEqual(pathFor("movements"), ["modules", "more", "inventory", "movements"]);
  assert.deepEqual(pathFor("match"), ["intelligence", "vision", "match"]);
  assert.deepEqual(pathFor("insights"), ["intelligence", "internal", "insights"]);
  assert.deepEqual(pathFor("zoho"), ["integrations", "zoho"]);
  assert.deepEqual(pathFor("printing"), ["integrations", "printing"]);
});

test("the Map has five parts, each with its own address, and old addresses still open the right part", () => {
  assert.deepEqual(directoryKeys, ["modules", "intelligence", "agents", "tech", "integrations"]);
  assert.deepEqual(directoryKeys.map(key => directories[key].name), ["App", "Intelligence", "Agents", "Technologies", "Integrations"]);
  for (const key of directoryKeys) {
    const query = params(directoryUrl(key));
    assert.ok(query.get("directory"), key);
    const state = journeyState(query.get("directory"), query.get("branch"));
    assert.equal(state.group, key);
    assert.equal(state.focus.id, directories[key].initial);
    assert.equal(state.parent.id, key);
  }
  assert.equal(journeyState("intelligence", null).focus.id, "internal");
  assert.equal(journeyState("integrations", null).focus.id, "zoho");
  assert.equal(journeyState("modules", null).group, "modules");
  assert.equal(journeyState("tech", null).group, "tech");
  assert.equal(journeyState(null, "purchase").group, "modules");
  // A terminal item directly under a part stays selected with its siblings.
  const printing = journeyState("integrations", "printing");
  assert.equal(printing.focus.id, "printing");
  assert.equal(printing.parent.id, "integrations");
  assert.equal(params(backToMap("workflow:bridge.printing")).get("branch"), "printing");
  assert.equal(params(backToMap("module:intelligence")).get("directory"), "intelligence");
  assert.notEqual(params(todayUrl).get("area"), params(workUrl).get("area"));
  // Logistics is the fourth place, linked the same way as the other three.
  assert.equal(params(logisticsUrl).get("area"), "logistics");
  assert.equal(new Set([todayUrl, workUrl, logisticsUrl].map(url => params(url).get("area"))).size, 3);
});

test("Depends on and Used by come from the graph and from shortcuts, and name each item's part", () => {
  const names = (list: { name: string }[]) => list.map(item => item.name);
  const of = (id: string) => dependencies(JOURNEYS[id]);
  // Graph edges.
  assert.deepEqual(names(of("zoho").usedBy), ["Accounting sync", "Accounting"]);
  assert.deepEqual(names(of("tally").usedBy), ["Accounting sync"]);
  assert.deepEqual(names(of("shopify").usedBy), ["Product & Stock", "Channel sync & variants"]);
  assert.deepEqual(names(of("whatsappapi").usedBy), ["WhatsApp"]);
  assert.deepEqual(names(of("decisions").dependsOn), ["Internal intelligence", "External intelligence"]);
  // Nothing is recorded about Razorpay's users, so nothing is shown.
  assert.deepEqual(of("razorpay"), { dependsOn: [], usedBy: [] });
  // A technology is used by what it points at. An agent depends on what it points at.
  assert.deepEqual(names(of("coordination").usedBy), ["Order Operations", "Customer Assistance", "Cash & Reconciliation"]);
  assert.deepEqual(names(of("models").usedBy), ["Cap categories", "Visual intelligence", "Visual matching", "Garment attributes"]);
  assert.deepEqual(names(of("coordination").dependsOn), ["Monitoring & reliability"]);
  // Data sync answers for its channel sync step, which depends on Shopify and is used by Mapping & Linking.
  assert.deepEqual(names(of("datasync").usedBy), ["Mapping & Linking", "Connections", "Accounting sync", "Zoho Books"]);
  assert.deepEqual(names(of("datasync").dependsOn), ["Shopify"]);
  assert.deepEqual(names(of("metaads").usedBy), ["Advertising"]);
  assert.deepEqual(names(of("founderhq").dependsOn), ["Monitoring & reliability"]);
  assert.ok(names(of("ops").dependsOn).includes("Agent coordination"));
  assert.ok(names(of("help").dependsOn).includes("Sales Orders"));
  // A parent answers for its steps, and never lists itself, its own steps or its parents.
  assert.deepEqual(names(of("purchase").dependsOn), ["Barcode scanning", "Invoice capture"]);
  for (const entry of Object.values(JOURNEYS)) {
    if (!entry.componentId) continue;
    const { dependsOn, usedBy } = dependencies(entry);
    for (const other of [...dependsOn, ...usedBy]) {
      assert.ok(other.componentId && !pathFor(other.id).includes(entry.id) && !pathFor(entry.id).includes(other.id), entry.id);
    }
    assert.equal(new Set(dependsOn).size, dependsOn.length, entry.id);
    assert.ok(!dependsOn.some(other => usedBy.includes(other)) || entry.kids.length > 0, entry.id);
  }
  assert.equal(partLabel(JOURNEYS.sync), "App · More");
  assert.equal(partLabel(JOURNEYS.purchase), "App");
  assert.equal(partLabel(JOURNEYS.cash), "Agent");
  assert.equal(partLabel(JOURNEYS.datasync), "Technology");
  assert.equal(partLabel(JOURNEYS.tally), "Integration");
  assert.equal(partLabel(JOURNEYS.external), "Intelligence");
});

test("untrusted branch names cannot select object properties or escape the map", () => {
  for (const id of ["__proto__", "constructor", "https://example.org", "missing"]) {
    assert.equal(journeyState("agents", id).focus.id, "whatsapp");
    assert.equal(journeyState(id, null).group, "modules");
    assert.deepEqual(pathFor(id), []);
  }
  assert.equal(journeyState("models", null).focus.id, "invoice");
  assert.equal(journeyState(null, null).focus.id, "purchase");
});
