import assert from "node:assert/strict";
import test from "node:test";
import { JOURNEYS, journeyParents } from "../lib/living-map/journeys";
import { backToMap, detailUrl, directoryFor, journeyState, mapUrl, pathFor } from "../app/internal/control-room/map/journey-model";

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
    const selected = journeyState(null, entry.id);
    assert.equal(selected.focus.id, entry.kids.length ? entry.id : journeyParents[entry.id]);
    assert.equal(selected.group, directoryFor(entry.id));
    const back = params(backToMap(entry.componentId));
    const branch = journeyState(back.get("directory"), back.get("branch"));
    assert.equal(branch.focus.id, entry.kids.length ? entry.id : journeyParents[entry.id]);
  }
});

test("agent and technology links lead to the actual journey, with no duplicate component", () => {
  assert.equal(directoryFor("whatsapp"), "agents");
  assert.equal(directoryFor("scanner"), "tech");
  assert.equal(directoryFor("vision"), "tech");
  assert.equal(directoryFor("jobs"), "modules");
  assert.ok(JOURNEYS.scanner.kids.includes("jobs"));
  assert.deepEqual(pathFor("receive"), ["modules", "purchase", "newpurchase", "receive"]);
  assert.deepEqual(pathFor("movements"), ["modules", "more", "inventory", "movements"]);
});

test("untrusted branch names cannot select object properties or escape the map", () => {
  for (const id of ["__proto__", "constructor", "https://example.org", "missing"]) {
    assert.equal(journeyState("agents", id).focus.id, "whatsapp");
    assert.deepEqual(pathFor(id), []);
  }
  assert.equal(journeyState("models", null).focus.id, "invoice");
  assert.equal(journeyState(null, null).focus.id, "purchase");
});
