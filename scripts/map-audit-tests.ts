import assert from "node:assert/strict";
import test from "node:test";
import { atlas } from "../lib/living-map/atlas";
import { JOURNEYS, journeyByComponent } from "../lib/living-map/journeys";
import { auditRows, componentAudit, journeyAudit, reviewFirst } from "../lib/living-map/map-audit";
import { journeyEvidence } from "../lib/living-map/journey-evidence";
import registry from "../docs/implementation/2026-11-27-v3/parity/state-registry.json";

const rows = auditRows(new Set(Object.keys(atlas)));

test("all 158 components resolve to one scoped review with evidence and a next action", () => {
  assert.equal(rows.length, 158);
  assert.equal(new Set(rows.map(r => r.id)).size, rows.length);
  for (const { id, audit } of rows) {
    assert.ok(audit.headline && audit.requirement && audit.observed && audit.gap && audit.action, id);
    const urls = audit.sources.map(([label, url]) => {
      assert.ok(label.trim());
      assert.match(url, /^https:\/\/github\.com\/Mady356\/threadflo\/((?:blob|tree)\/[a-f0-9]{40}\/|pull\/\d+(\/files)?$)/);
      return url;
    });
    assert.ok(urls.length && new Set(urls).size === urls.length, id);
    if (audit.kind === "Journey") {
      assert.ok(urls.length >= 2, id);
      assert.equal(journeyEvidence[journeyByComponent[id].id].score, audit.score);
    } else assert.equal(audit.score, undefined);
    assert.ok(!("score" in atlas[id]));
  }
  for (const invalid of ["constructor", "toString", "__proto__", "missing"]) {
    assert.equal(componentAudit(invalid), undefined);
    assert.equal(journeyAudit(invalid), undefined);
  }
});

test("a partial registry cannot leak priority rows, proposed orders never prompt implementation", () => {
  assert.deepEqual(auditRows(new Set()), []);
  assert.deepEqual(auditRows(new Set(["module:more", "unknown"])).map(row => row.id), ["module:more"]);
  assert.deepEqual(rows.filter(row => row.rank >= 0).map(row => row.id), reviewFirst.map(id => JOURNEYS[id].componentId));
  const decisions = rows.filter(row => row.audit.kind === "Decision");
  // Supplier ordering (three), plus the sixteen items whose code is only on an open pull request.
  // The four second-HQ items reached main through #136 and are now references.
  assert.equal(decisions.length, 19);
  decisions.forEach(row => assert.match(row.audit.action, /Do not implement/));
  for (const id of ["intelligence:competitors", "intelligence:decisions", "intelligence:reorder", "intelligence:assortment"])
    assert.equal(rows.find(row => row.id === id)!.audit.kind, "Reference", id);
  // Planned code links its pull request's files instead of the generic proposal scope.
  const listing = rows.find(row => row.id === "agent:listing-studio")!.audit;
  assert.deepEqual(listing.sources.map(([label]) => label), ["Review #152", "Planned code · #152"]);
  assert.ok(rows.find(row => row.id === "workflow:purchase.orders")!.audit.sources.some(([label]) => label === "Proposal scope"));
  assert.equal(rows.filter(row => row.audit.kind === "Reference").length, 73);
  // A later addition is reviewed against its recorded gap and carries no suggested score.
  for (const id of ["technology:agents", "intelligence:external", "integration:tally", "integration:razorpay"]) {
    const { audit } = rows.find(row => row.id === id)!;
    assert.equal(audit.kind, "Reference");
    assert.equal(audit.score, undefined);
  }
  assert.match(rows.find(row => row.id === "integration:shopify")!.audit.gap, /OAuth connect is built \(#160\).*No live connection has been verified/);
  assert.equal(rows.find(row => row.id === "integration:shopify")!.audit.group, "Integrations");
  assert.equal(rows.find(row => row.id === "technology:sync")!.audit.group, "Technologies");
});

test("directories, experiments and supporting components stay out of the proposed scores", () => {
  assert.equal(rows.filter(row => row.audit.kind === "Journey").length, 66);
  assert.equal(rows.filter(row => row.audit.score === 2).length, 24);
  assert.equal(rows.filter(row => row.audit.score === 3).length, 35);
  for (const id of ["records", "employees", "bridge", "agents", "storefront", "tech", "vision", "match", "attributes"])
    assert.equal(journeyEvidence[id].score, undefined);
  for (const id of ["returnreview", "jobreceive", "sell", "transfers"]) {
    const links = journeyAudit(id)!.sources.map(([, url]) => url);
    assert.ok(links.some(url => url.includes("/8e2c76fa")));
    assert.ok(links.some(url => url.includes("/6da7407b")));
  }
});

test("historical coverage is distinct from a new release check", () => {
  const counts = ["Purchase", "Production", "Sales", "More", "Bridge"].map(name => {
    const states = registry.states.filter(row => row.module === name);
    return [states.length, states.filter(row => row.actual.some(a => a.source === "Authenticated local Supabase")).length];
  });
  assert.deepEqual(counts, [[113, 101], [71, 51], [156, 89], [203, 187], [52, 0]]);
});
