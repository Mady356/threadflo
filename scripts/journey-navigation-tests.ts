import assert from "node:assert/strict";
import test from "node:test";
import { JOURNEYS, journeyParents } from "../lib/living-map/journeys";
import { backToMap, detailUrl, directories, directoryFor, directoryKeys, directoryUrl, journeyState, mapUrl, pathFor, todayUrl, workUrl } from "../app/internal/control-room/map/journey-model";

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
  assert.equal(directoryFor("sync"), "integrations");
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
