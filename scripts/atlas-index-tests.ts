import assert from "node:assert/strict";
import test from "node:test";
import inventory from "../docs/implementation/2026-11-27-v3/parity/figma-inventory.json";
import registry from "../docs/implementation/2026-11-27-v3/parity/state-registry.json";
import { atlas, ROOT_ID } from "../lib/living-map/atlas";
import files from "../lib/living-map/atlas-routes.json";
import { designFrame, designMatches, hasDesign, projectDesigns, projectRoutes, routeFiles } from "../lib/living-map/atlas-index";

const index = projectDesigns(registry.states, inventory);
const returns = { frames: [], families: [6] };

test("the historical design index preserves all source states, capture links and readiness caveats", () => {
  assert.equal(index.rows.length, 595);
  assert.equal(index.families.length, 34);
  assert.equal(index.rows.flatMap(row => row.captures).length, 706);
  assert.equal(index.rows.filter(row => row.area === "Purchase").length, 113);
  assert.equal(index.rows.filter(row => row.readiness === "UNASSESSED").length, 527);
  assert.equal(index.rows.filter(row => row.readiness === "UNVERIFIED").length, 68);
  const serialized = JSON.stringify(index);
  assert.doesNotMatch(serialized, /"route"|"observation"|"checkpointReview"|https?:\/\//);
});

test("family mapping survives source reordering, and Sales Orders do not become supplier POs", () => {
  const reversed = projectDesigns([...registry.states].reverse(), [...inventory].reverse());
  assert.deepEqual(index.families, reversed.families);
  const rows = reversed.rows.filter(row => hasDesign(returns, row));
  assert.equal(rows.length, 35);
  assert.ok(rows.every(row => row.area === "Purchase"));
  const sales = reversed.rows.filter(row => row.family === 15);
  assert.equal(sales.length, 45);
  assert.ok(sales.every(row => row.area === "Sales" && !hasDesign(returns, row)));
  assert.ok(!index.rows.some(row => hasDesign({ frames: [], families: [] }, row)));
});

test("scoped search matches an exact design node and natural-language keywords", () => {
  const rows = index.rows.filter(row => hasDesign(returns, row));
  const find = (value: string) => rows.filter(row => designMatches(row, index.families[row.family], value));
  const matches = find("return TWO locations");
  assert.equal(matches.length, 3);
  const [row] = find("2873-92844");
  assert.equal(row.title, "Review return · two locations");
  assert.ok(hasDesign({ frames: ["2873:92844"], families: [] }, row));
  assert.equal(designFrame(row.id), registry.states.find(item => item.node === row.id)?.figma);
  assert.deepEqual(find("Invoice upload"), []);
});

test("drift, duplicates, mismatched Figma nodes and arbitrary capture locations fail closed", () => {
  const states = registry.states;
  const first = states[0];
  assert.throws(() => projectDesigns(states.slice(1), inventory), /inventory_drift/);
  assert.throws(() => projectDesigns([...states, first], inventory), /inventory_drift/);
  assert.throws(() => projectDesigns([{ ...first, figma: designFrame("2873:92844") }, ...states.slice(1)], inventory), /reference_drift/);
  assert.throws(() => projectDesigns([{ ...first, actual: [{ file: "actual/2931-22227-../../test.png" }] },
    ...states.slice(1)], inventory), /capture_drift/);
});

test("the route index distinguishes policy redirects, unavailable pages, handlers, groups and capture matches", () => {
  assert.deepEqual(routeFiles(files), files);
  const routes = projectRoutes(files, registry.states);
  const get = (path: string) => routes.find(row => row.path === path);
  assert.equal(get("/api/internal/living-map/atlas")?.kind, "api");
  assert.equal(get("/auth/callback")?.kind, "handler");
  assert.equal(get("/purchase/debit-notes")?.kind, "unavailable");
  assert.equal(get("/inward")?.destination, "/purchase/purchase-entry");
  assert.equal(get("/bridge")?.file, "app/bridge/(shell)/page.tsx");
  assert.ok(get("/purchase")?.frames.includes("2931:22227"));
  assert.doesNotMatch(JSON.stringify(routes), /\?|https?:\/\/|#|[a-f0-9]{8}-[a-f0-9]{4}-/);
});

test("route projection strips query values and prefers a literal page to its parameterized sibling", () => {
  const routes = projectRoutes(["app/items/[id]/page.tsx", "app/items/new/page.tsx", "app/items/not-a-page.ts"], [
    { node: "1:2", actual: [{ route: "/items/new?token=secret" }] },
    { node: "2:3", actual: [{ route: "/items/customer-id#hidden" }, { route: "/items/another" }] },
  ]);
  assert.deepEqual(routes.map(row => [row.path, row.frames]), [["/items/[id]", ["2:3"]], ["/items/new", ["1:2"]]]);
  assert.doesNotMatch(JSON.stringify(routes), /secret|customer-id|hidden|another/);
  assert.throws(() => routeFiles(["app/../route.ts"]), /unsafe_route_manifest/);
  assert.throws(() => routeFiles(["app/path?token=x/route.ts"]), /unsafe_route_manifest/);
});

test("shared screens resolve to their actual component and each reviewed state has a home", () => {
  const owners = (id: string) => Object.keys(atlas).filter(key =>
    hasDesign(atlas[key], index.rows.find(row => row.id === id)!));
  for (const [id, key] of [
    ["2965:33119", ROOT_ID], ["2965:38577", "step:masters.business"], ["2965:38886", "step:masters.naming"],
    ["2965:39205", "entity:purchase"], ["2967:39803", "workflow:production.job-receive"],
    ["2967:39590", "workflow:sales.return"], ["2967:41471", "entity:sale"],
  ]) assert(owners(id).includes(key), id);
  assert.deepEqual(index.rows.filter(row => !Object.values(atlas).some(scope => hasDesign(scope, row))), []);
  assert(!index.rows.some(row => hasDesign(atlas["workflow:purchase.orders"], row)));
});
