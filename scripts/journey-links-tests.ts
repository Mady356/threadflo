import assert from "node:assert/strict";
import test from "node:test";
import registry from "../docs/implementation/2026-11-27-v3/parity/state-registry.json";
import { JOURNEYS, journeyParents } from "../lib/living-map/journeys";
import { figmaClient, hasJourneyPreview, journeyFrames, journeyPullRequests, nextCheck, prototypeEmbed, prototypeOpen } from "../lib/living-map/journey-links";
import { screenBelongs, screenCount, screenItem } from "../lib/living-map/design-screens";

const visible = new Set(Object.values(JOURNEYS).map(entry => entry.componentId).filter(Boolean));

test("the five module briefs lead with exact design frames and reviewed PRs", () => {
  for (const [id, frames, prs] of [
    ["purchase", ["2931-22227", "2873-90094", "2947-26521"], [21, 100, 117, 136]],
    ["production", ["2940-22547", "2940-22624", "2940-23104"], [23, 75, 136]],
    ["sales", ["2956-26634", "2956-27156", "2959-29539"], [111, 103, 136]],
    ["more", ["2965-33119", "2965-34130", "2965-38324"], [77, 41, 136]],
    ["bridge", ["2973-98493", "2973-98519", "2973-98739"], [65, 44, 136]],
  ] as const) {
    assert.ok(!journeyParents[id] || ["modules", "integrations"].includes(journeyParents[id]));
    const entry = JOURNEYS[id];
    assert.deepEqual(journeyFrames(entry, visible).slice(0, 3).map(f => f.id), frames);
    assert.deepEqual(journeyPullRequests(entry).map(p => p.number), prs);
  }
});

test("a component can preview its own designs and visible children only", () => {
  const scope = new Set(["module:purchase", "module:sales"]);
  assert.deepEqual(journeyFrames(JOURNEYS.purchase, scope).map(f => f.id), ["2931-22227"]);
  assert.deepEqual(journeyFrames(JOURNEYS.sales, scope).map(f => f.id), ["2956-26634"]);
  assert.deepEqual(journeyFrames(JOURNEYS.receive, scope), []);
  assert.deepEqual(journeyFrames(JOURNEYS.whatsapp, visible), []);
  assert.deepEqual(journeyFrames(JOURNEYS.vision, visible), []);
  assert.match(journeyFrames(JOURNEYS.match, visible)[0].href, /ma4D4N0ZqiLaChtxI3g50W.*15-102$/);
});

test("PRs distinguish inherited work from direct work without following cross-links", () => {
  assert.ok(journeyPullRequests(JOURNEYS.newpurchase).every(p => p.inherited));
  assert.deepEqual(journeyPullRequests(JOURNEYS.receive).map(p => [p.number, p.inherited]), [[21, false], [102, false]]);
  assert.deepEqual(journeyPullRequests(JOURNEYS.ops).map(p => p.number), [90, 137, 148, 158]);
  assert.deepEqual(journeyPullRequests(JOURNEYS.stock).map(p => p.number), [89, 85, 87, 137, 148]);
  assert.deepEqual(journeyPullRequests(JOURNEYS.scanner).map(p => p.number), [75]);
  // Moving to Integrations keeps each item's own reviews and lends none to its new neighbours.
  assert.deepEqual(journeyPullRequests(JOURNEYS.sync).map(p => [p.number, p.inherited]), [[65, false]]);
  assert.deepEqual(journeyPullRequests(JOURNEYS.printing).map(p => [p.number, p.inherited]), [[44, false]]);
  assert.deepEqual(journeyPullRequests(JOURNEYS.zoho).map(p => [p.number, p.inherited]), [[160, false]]);
  // #136 changed Intelligence as a whole, so Ask shows it only as related work.
  assert.deepEqual(journeyPullRequests(JOURNEYS.ask).map(p => [p.number, p.inherited]), [[136, true]]);
  assert.deepEqual(journeyPullRequests(JOURNEYS.match).map(p => p.number), [104, 150]);
});

test("closed PRs whose work reached main through #136 say so instead of looking abandoned", () => {
  const competitor = journeyPullRequests(JOURNEYS.competitors);
  assert.deepEqual(competitor.map(p => [p.number, p.state, p.absorbedBy]), [[109, "Closed", 136], [151, "Draft", undefined]]);
  assert.deepEqual(journeyPullRequests(JOURNEYS.geography).map(p => p.state), ["Merged"]);
  assert.equal(journeyPullRequests(JOURNEYS.purchase).find(p => p.number === 100)?.absorbedBy, 136);
  assert.equal(journeyPullRequests(JOURNEYS.purchase).find(p => p.number === 136)?.state, "Merged");
  // The storefront stack is still open and not on main.
  assert.deepEqual(journeyPullRequests(JOURNEYS.storefront).map(p => p.state), Array(7).fill("Draft"));
  assert.ok(journeyPullRequests(JOURNEYS.storefront).every(p => !p.absorbedBy));
});

test("all registered journeys have readable checks and canonical, unique references", () => {
  for (const entry of Object.values(JOURNEYS)) {
    if (!entry.componentId) continue;
    assert.ok(nextCheck(entry).trim());
    const frames = journeyFrames(entry, visible);
    assert.equal(new Set(frames.map(f => f.id)).size, frames.length);
    if (entry.frame) assert.equal(frames[0].id, entry.frame);
    for (const f of frames) {
      assert.match(f.id, /^\d+-\d+$/);
      assert.equal(new URL(f.href).searchParams.get("node-id"), f.id);
      assert.ok(f.label.trim() && f.title.trim());
    }
    const prs = journeyPullRequests(entry);
    assert.equal(new Set(prs.map(p => p.number)).size, prs.length);
    for (const p of prs) assert.equal(p.href, "https://github.com/Mady356/threadflo/pull/" + p.number);
  }
});

test("previews use registered Figma references and keep link-only frames explicit", () => {
  const ids = new Set(Object.values(JOURNEYS).flatMap(entry => journeyFrames(entry, visible).map(f => f.id)));
  const sources = new Map(registry.states.map(state => [state.node.replace(":", "-"), state]));
  // 10-217 is the Intelligence architecture frame in the founder Figma document.
  assert.deepEqual([...ids].filter(id => !hasJourneyPreview(id)).sort(), ["10-217", "15-102", "3022-2431"]);
  for (const id of ids) {
    if (!hasJourneyPreview(id)) continue;
    const state = sources.get(id);
    assert.ok(state);
    assert.equal(state.reference, "reference/" + id + ".png");
    assert.match(state.referenceSha256, /^[0-9a-f]{64}$/);
  }
  assert.ok(!hasJourneyPreview("../actual/2931-22227"));
  assert.ok(!hasJourneyPreview("constructor"));
});

test("a design opens as a prototype that starts at the item's own frame, and nothing else is turned into an address", () => {
  const embed = prototypeEmbed("2931-22227")!;
  assert.match(embed, /^https:\/\/embed\.figma\.com\/proto\/ecM1Kq4dgHe4s4uuesqtK7\/Threadflo\?embed-host=threadflo-hq&node-id=2931-22227&starting-point-node-id=2931-22227&/);
  assert.match(embed, /footer=false&viewport-controls=false&device-frame=false&scaling=scale-down&content-scaling=fixed$/);
  assert.equal(prototypeOpen("2931-22227"), "https://www.figma.com/proto/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2931-22227&starting-point-node-id=2931-22227&scaling=scale-down");
  for (const bad of ["", "2931:22227", "2931-22227&x=1", "https://example.com", "a-b"]) assert.deepEqual([prototypeEmbed(bad), prototypeOpen(bad)], [null, null]);
  // HQ's client id at Figma is added only when it looks like one.
  assert.match(prototypeEmbed("2931-22227", figmaClient("AbCd1234efGH"))!, /&content-scaling=fixed&client-id=AbCd1234efGH$/);
  for (const bad of [undefined, "", "short", "has space 12345", "x&client-id=1234567"]) assert.equal(figmaClient(bad), null);
});

test("a screen of the prototype leads to its own Map item, else to the item that lists it, else to its module", () => {
  const item = (node: unknown) => screenItem(node)?.componentId ?? null;
  // An item's own frame, in either spelling of the id.
  assert.deepEqual([item("2931:22227"), item("2931-22227"), item("2956:26634")], ["module:purchase", "module:purchase", "workflow:sales.sale"]);
  // The Sales home is also the Sell feature's screen. On either page it is that page's own, so nothing points away.
  assert.deepEqual([screenBelongs("2956:26634", "module:sales"), screenBelongs("2956-26634", "workflow:sales.sale"), screenBelongs("2956:26634", "module:purchase"), screenBelongs("2956:26634", "nothing:here")], [true, true, false, false]);
  // A frame three items name as theirs belongs to the feature, not to its step or model.
  assert.equal(item("2873:90094"), "workflow:purchase.new");
  // A screen no item names falls to the module whose approved section holds it.
  assert.equal(item("2931:22299"), "module:purchase");
  assert.ok(screenCount() > 500);
  for (const unknown of ["1:2", "", "javascript:1", null, 7, "2931:22227 x"]) assert.equal(item(unknown), null);
});
