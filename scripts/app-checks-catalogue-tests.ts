/** Share a catalogue: synthetic items only. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  catalogueDesigns, catalogueFile, catalogueRequest, catalogueSnapshot, catalogueView, chosenDesigns, mayShareWholesale,
  type CatalogueDetails, type CatalogueRow,
} from "@/lib/app-checks/catalogue";
import { CATALOGUE_LIMIT } from "@/lib/app-checks/catalogue-limit";
import { planCatalogue } from "@/lib/intelligence/wholesale-catalogue";
import { renderCataloguePdf } from "@/lib/intelligence/wholesale-catalogue/render-pdf";
import type { ProductKnowledge, ResolvedField } from "@/lib/passport/resolved";
import { readPdfText } from "@/lib/server/pdf-text";

const TODAY = "2026-12-25";
const row = (id: string, over: Partial<CatalogueRow> = {}): CatalogueRow => ({
  id, title: `Kurta ${id}`, category: "kurta", parent_product_id: null, item_master_id: null, wholesale_rate: 1200,
  internal_code: null, code: `KS-${id}`, colour: null, size: null, ...over,
});
const field = (attribute: string, value: unknown, reviewed = true, region: string | null = null) => ({
  key: attribute, target: { component_id: "main", region_id: region }, attribute, conflicts: [],
  selected: reviewed ? { value, availability: "value" } : null, suggestions: reviewed ? [] : [{ value, availability: "value" }],
}) as unknown as ResolvedField;
const knowledge = (...fields: ResolvedField[]): ProductKnowledge => ({ version: 1, scope: null, revision: 1, fields, legacy: { status: "available", claims: [] } });
const good = (id: string): CatalogueDetails => ({ photo: `photo-${id}`, olderPhoto: false, knowledge: knowledge(field("materials.fabric_name", ["cotton"])) });

function build(rows: CatalogueRow[], details: Record<string, CatalogueDetails> = {}, rates = new Map<string, unknown>(), unchecked = 0) {
  const designs = catalogueDesigns(rows, rates);
  const read = new Map(designs.map((design) => [design.row.id, details[design.row.id] || good(design.row.id)]));
  const snapshot = catalogueSnapshot("branch", TODAY, designs, read), request = catalogueRequest("Meera Textiles", TODAY);
  return { plan: planCatalogue(snapshot, request), view: catalogueView(snapshot, request, designs, read, { unchecked }) };
}
const items = (plan: ReturnType<typeof build>["plan"]) => plan.pages.flatMap((page) => (page.kind === "products" ? page.items : []));

test("ready designs and the plain reason for each one left out", () => {
  const { view } = build([
    row("1"), row("2"), row("3"), row("4"), row("5", { wholesale_rate: null }), row("6"), row("7"), row("8", { wholesale_rate: 0 }),
  ], {
    3: { ...good("3"), photo: null }, 4: { ...good("4"), photo: null },
    6: { ...good("6"), knowledge: knowledge(field("materials.fabric_name", ["silk"], false)) },
    7: { photo: null, olderPhoto: true, knowledge: null },
  });
  assert.equal(view!.ready, 2);
  assert.deepEqual(view!.leftOut, [
    { label: "No main photo", designs: 2 }, { label: "Older photo, take a new one", designs: 1 },
    { label: "No wholesale price", designs: 2 }, { label: "Details not checked yet", designs: 1 },
  ]);
  assert.deepEqual(view!.designs[0], { id: "1", name: "Kurta 1", detail: "KS-1 · ₹1,200" });
  assert.equal(view!.note, null);
});

test("nothing ready still says why", () => {
  assert.equal(build([]).view, null);
  const view = build([row("1", { wholesale_rate: null })]).view!;
  assert.deepEqual([view.ready, view.designs, view.leftOut], [0, [], [{ label: "No wholesale price", designs: 1 }]]);
  assert.equal(build([row("1", { wholesale_rate: "abc" }), row("2", { wholesale_rate: -4 })]).view!.ready, 0);
  const unchecked = build([row("1")], { 1: { ...good("1"), knowledge: knowledge(field("materials.fabric_name", ["silk"], false)) } }).view!;
  assert.deepEqual(unchecked.leftOut, [{ label: "Details not checked yet", designs: 1 }]);
});

test("colours are one design, with one price or none", () => {
  const colour = (id: string, over: Partial<CatalogueRow>) => row(id, { parent_product_id: "1", wholesale_rate: null, ...over });
  const { view, plan } = build([row("1"), colour("2", { colour: "red", size: "S" }), colour("3", { colour: "red", size: "M" }), colour("4", { colour: "navy_blue" })]);
  assert.equal(view!.ready, 1);
  assert.deepEqual(items(plan)[0].variants.map((line) => [line.colourway, line.sizes, line.stock]),
    [["Red", ["S", "M"], "Stock to be confirmed"], ["Navy blue", [], "Stock to be confirmed"]]);
  const mixed = build([row("9"), row("1"), colour("2", { wholesale_rate: 1500 })]).view!;
  assert.deepEqual(mixed.leftOut, [{ label: "Colours have different prices", designs: 1 }]);
  // A colour whose design is archived or elsewhere stands alone, as on the Items list.
  assert.equal(build([colour("2", { wholesale_rate: 900 })]).view!.ready, 1);
});

test("the linked price list wins, as it does on a sale", () => {
  assert.equal(items(build([row("1", { item_master_id: "m" })], {}, new Map([["m", 999]])).plan)[0].pricePaise, 99900);
  assert.equal(items(build([row("1", { item_master_id: "m" })], {}, new Map([["m", null]])).plan)[0].pricePaise, 120000);
});

test("only checked details are printed", () => {
  const { plan } = build([row("1")], { 1: { ...good("1"), knowledge: knowledge(
    field("pattern.family", ["solid"]), field("colour.primary", "gold_tone"), field("materials.fabric_name", ["cotton", "silk"]),
    field("work.technique", ["zari_work"], false), field("package.relationship", "optional"), field("colour.primary", "red", true, "border")) } });
  assert.deepEqual(items(plan)[0].details, ["Fabric: Cotton, Silk", "Colour: Gold tone", "Pattern: Plain", "Colour, border: Red"]);
});

test("a part-read list says so", () => {
  assert.match(build([row("1")], {}, new Map(), 1250).view!.note!, /newest .* 1,250 older ones were not/);
});

test("the PDF says prices include GST, prints no stock promise and holds Hindi names", async () => {
  const { plan } = build([row("1", { colour: null }), row("2", { title: "बनारसी साड़ी" })]);
  const font = new Uint8Array(readFileSync("public/fonts/threadflo/Manrope-PDF-Regular.ttf"));
  const indic = new Uint8Array(readFileSync("public/fonts/threadflo/TiroDevanagariHindi-Regular.ttf"));
  const bytes = await renderCataloguePdf(plan, { font, indic });
  const text = (await readPdfText(Buffer.from(bytes)))!.pages.map((page) => page.text).join("\n").replace(/\s+/g, " ");
  assert.match(text, /₹1,200 \/ piece, with GST/);
  assert.match(text, /include GST\. Stock and terms are confirmed/);
  assert.match(text, /Smallest order: ask us/);
  assert.match(text, /[\u0900-\u097f]/);
  assert.doesNotMatch(text, /available|\bagent\b|\bAI\b|undefined|null/i);
  assert.ok(bytes.byteLength < 1024 * 1024);
  // Without that knowledge the engine makes no claim about GST.
  assert.doesNotMatch(JSON.stringify(planCatalogue({ merchantId: "b", capturedAt: TODAY, tiers: ["wholesale"], products: [] },
    { ...catalogueRequest("M", TODAY), pricesIncludeGst: undefined })), /GST\b(?!IN)/);
});

test("wholesale prices: only the people who may share them, and not where a branch says no", () => {
  for (const role of ["owner", "admin", "manager"] as const) {
    assert.equal(mayShareWholesale(role, []), true);
    for (const key of ["share_product", "browse_sale_products", "sales_entry", "share_wholesale_price"])
      assert.equal(mayShareWholesale(role, [{ permissions: { view: true } }, { permissions: { [key]: false } }]), false);
  }
  for (const role of ["sales", "purchase", "production", "inventory", "viewer"] as const) assert.equal(mayShareWholesale(role, [{ permissions: { view: true, share_wholesale_price: true } }]), false);
});

test("chosen designs are bounded and exact", () => {
  const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  assert.equal(chosenDesigns([id(1), id(2)])!.length, 2);
  for (const bad of [undefined, [], ["x"], [id(1), id(1)], [1], Array.from({ length: CATALOGUE_LIMIT + 1 }, (_, n) => id(n))]) assert.equal(chosenDesigns(bad), null);
  assert.equal(catalogueFile('Meera "T"\r\n / Co', TODAY), "Meera-T-Co-catalogue-2026-12-25.pdf");
  assert.equal(catalogueFile("मीरा", TODAY), "Shop-catalogue-2026-12-25.pdf");
});

test("access comes before reads, in the check and in the PDF route; nothing is stored", () => {
  const reader = readFileSync("lib/server/checks/catalogue.ts", "utf8"), route = readFileSync("app/api/checks/catalogue-pdf/route.ts", "utf8");
  for (const entry of ["export const catalogueCheck", "export async function cataloguePdf"]) {
    const body = reader.slice(reader.indexOf(entry));
    assert.ok(body.indexOf("catalogueAccess(") > 0 && body.indexOf("catalogueAccess(") < body.indexOf("load("));
  }
  assert.ok(route.indexOf("checksReleased(entity)") < route.indexOf("passportActor(request)"));
  assert.doesNotMatch(reader + route, /\.(insert|update|delete|upsert|upload)\(|cost|purchase_rate/);
});

test("plain words", () => {
  const screen = readFileSync("components/threadflo/checks/ShareCatalogue.tsx", "utf8").replace(/^import.*$/gm, "");
  assert.doesNotMatch(JSON.stringify(build([row("1")])) .replace('"agent":"wholesale-catalogue"', "") + screen, /\bagent\b|\bAI\b|engine|insight|—/i);
});
