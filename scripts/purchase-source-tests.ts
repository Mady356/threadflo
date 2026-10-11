import assert from "node:assert/strict";
import { storePurchaseSource, normalizeSupplierName, type PurchaseSource } from "../lib/threadflo/purchase-source";
import { createServerPurchaseSource } from "../lib/threadflo/purchase-source-server";
import { catalogueView, supplierList, supplierSlice, businessCodes, type SupplierSlice } from "../lib/server/purchase-source";
import { settleCatalogue } from "../lib/operational/derive-catalogue";
import { mapPurchaseItems } from "../lib/threadflo/purchase-matching";
import { productLine, type Store } from "../lib/threadflo/data";
import { matchPurchaseLine } from "../lib/intelligence/match";
import type { VoucherDocument } from "../lib/threadflo/voucher-config";

/**
 * Parity harness for Purchase Entry's data source. One raw snapshot feeds both
 * the store (as the browser settles it) and the server source (as the endpoint
 * slices it). "reference" functions are the pre-refactor inline expressions from
 * VoucherForm/PurchaseEntry, verbatim; every source must give the same answers.
 */
const at = "2026-10-01T00:00:00Z";
const party = (id: string, name: string, party_type: string, gstin?: string) =>
  ({ id, name, party_type, gstin: gstin ?? null, notes: "", created_at: at }) as Store["parties"][number];
const product = (id: string, title: string, extra: Partial<Store["products"][number]>) =>
  ({ id, title, product_type: "finished", category: "Saree", status: "active", origin_entity_id: "branch-a", current_entity_id: "branch-a", created_at: at, updated_at: at, color_note: "", price_band: "", ...extra }) as Store["products"][number];

const parties = [
  party("sup-kalpna", "Kalpnaa Handicraft Sarees LLP", "supplier", "24ABCDE1234F1Z5"),
  party("sup-rani", "Rani Textiles", "manufacturer", "24RANIT1234F1Z9"),
  party("sup-dup-1", "Twin Mills", "supplier", "24TWINS0000F1Z1"),
  party("sup-dup-2", "Twin Mills Unit 2", "supplier", "24TWINS0000F1Z1"),
  party("cust-kalpna", "Kalpnaa Customer", "customer", "24ABCDE1234F1Z5"),
  party("karigar", "Rani Karigar", "karigar"),
];
const products = [
  product("p-direct", "Ikat Saree", { supplier_id: "sup-kalpna", supplier_item_code: "KS-101", business_product_code: "KHSL-SAR-101" }),
  product("p-banarasi", "Banarasi Saree", { supplier_id: "sup-kalpna", supplier_item_code: "KS-208", business_product_code: "KHSL-SAR-208" }),
  // Linked to Kalpnaa only through the Item Master derived from its purchase line.
  product("p-via-line", "Tussar Saree", { supplier_item_code: "KS-300", business_product_code: "KHSL-SAR-300" }),
  product("p-other-branch", "Ikat Saree B", { supplier_id: "sup-kalpna", current_entity_id: "branch-b", supplier_item_code: "KS-101" }),
  product("p-archived", "Old Saree", { supplier_id: "sup-kalpna", supplier_item_code: "KS-999", status: "archived" }),
  product("p-rani", "Rani Set", { supplier_id: "sup-rani", supplier_item_code: "RT-1", business_product_code: "RT-SET-1" }),
  product("p-unrelated", "House Brand Stole", { business_product_code: "HB-STO-1" }),
];
const purchases = [
  { id: "pur-1", supplier_id: "sup-kalpna", invoice_date: "2026-09-01", created_at: "2026-09-01T10:00:00Z", company_entity_id: "branch-a" },
  { id: "pur-2", supplier_id: "sup-kalpna", invoice_date: "2026-09-20", created_at: "2026-09-20T10:00:00Z", company_entity_id: "branch-a" },
  { id: "pur-3", supplier_id: "sup-rani", invoice_date: "2026-09-05", created_at: "2026-09-05T10:00:00Z", company_entity_id: "branch-a" },
];
const purchaseLines = [
  { id: "pl-1", purchase_entry_id: "pur-1", product_id: "p-banarasi", raw_description: "Banarasi saree", supplier_item_code: "KS-208", quantity: 4, rate: 3000, unit: "pcs", hsn_code: "5007", gst_rate: 5 },
  { id: "pl-2", purchase_entry_id: "pur-2", product_id: "p-banarasi", raw_description: "Banarasi saree", supplier_item_code: "KS-208", quantity: 2, rate: 3200, unit: "pcs", hsn_code: "5007", gst_rate: 5 },
  { id: "pl-3", purchase_entry_id: "pur-2", product_id: "p-via-line", raw_description: "Tussar", supplier_item_code: "KS-300", quantity: 3, rate: 2100, unit: "mtr", hsn_code: "5007", gst_rate: 12 },
  { id: "pl-4", purchase_entry_id: "pur-3", product_id: "p-rani", raw_description: "Rani set", supplier_item_code: "RT-1", quantity: 1, rate: 9000, unit: "set", hsn_code: "6204", gst_rate: 12 },
  { id: "pl-5", purchase_entry_id: "pur-2", raw_description: "Freight charges", quantity: 1, rate: 500 },
];
const inventoryUnits = [
  { id: "u-1", product_id: "p-direct", location_id: "loc-a", company_entity_id: "branch-a", quantity: 2, status: "in_stock", cost_price: 2500 },
  { id: "u-2", product_id: "p-banarasi", location_id: "loc-a", company_entity_id: "branch-a", quantity: 6, status: "in_stock", cost_price: 3100 },
];
const media = [{ id: "m-1", product_id: "p-direct", media_type: "image", purpose: "product_photo", media_url: "https://example.invalid/ikat.jpg" }];
const snapshot = {
  businessGroup: { id: "group" }, parties, products, purchases, purchaseLines, inventoryUnits, saleLines: [], media,
} as unknown as Parameters<typeof catalogueView>[0];

// The browser: first derivation then settled reconciliation, as the operational store runs them.
const settled = settleCatalogue({ businessId: "group", products: snapshot.products!, purchases: snapshot.purchases!, purchaseLines: snapshot.purchaseLines!, inventoryUnits: snapshot.inventoryUnits!, parties });
const store = {
  operationalHydrated: true, purchaseBranchesLoaded: true, operationalLoadError: "", retryOperationalLoad: () => undefined,
  businessGroup: { id: "group", name: "Fixture" }, activeUser: { id: "user", name: "Operator" }, isSyntheticDemo: false,
  activeEntityId: "branch-a", setActiveEntityId: () => undefined,
  companyEntities: [{ id: "branch-a", name: "Branch A", gstin: "24AAAAA0000A1Z5" }], locations: [{ id: "loc-a", company_entity_id: "branch-a", name: "Godown", location_type: "godown" }],
  parties, products: settled.products, itemMasters: settled.itemMasters, purchaseLines: settled.purchaseLines,
  getCurrentProductVersion: () => null, inventoryUnits, saleLines: [], media,
} as unknown as Store;

// The server: the endpoint's slice functions over the same snapshot.
function serverSource(): PurchaseSource {
  const view = catalogueView(snapshot);
  const slices = new Map<string, SupplierSlice>();
  return createServerPurchaseSource({
    data: { user: { id: "user", role: "owner" }, business: { id: "group", name: "Fixture" }, entities: [{ id: "branch-a", name: "Branch A", gstin: "24AAAAA0000A1Z5" }], locations: [{ id: "loc-a", name: "Godown", company_entity_id: "branch-a", location_type: "godown" }], activeEntityId: "branch-a" },
    suppliers: JSON.parse(JSON.stringify(supplierList(view))),
    codes: businessCodes(view),
    slices,
    // Round-trip through JSON as the HTTP response does.
    prepareSupplier: async (id) => { if (id) slices.set(id, JSON.parse(JSON.stringify(supplierSlice(view, id)))); },
    loadError: "", retry: () => undefined, setActiveEntityId: () => undefined,
    userId: "user", userName: "Operator", afterCommit: () => undefined,
  });
}

// --- Pre-refactor reference expressions (VoucherForm.applyCapturedInvoice, PurchaseEntry) ---
const reference = {
  suppliersByGstin: (gstin: string) => store.parties.filter((p) => ["supplier", "manufacturer"].includes(p.party_type) && p.gstin?.trim().toUpperCase() === gstin?.trim().toUpperCase()),
  suppliersByName: (supplierName: string) => {
    const name = String(supplierName || "").toLowerCase().replace(new RegExp("[^\\p{L}\\p{N}]", "gu"), "");
    return name ? store.parties.filter((p) => ["supplier", "manufacturer"].includes(p.party_type)).filter((p) => { const n = p.name.toLowerCase().replace(new RegExp("[^\\p{L}\\p{N}]", "gu"), ""); return n && (n.includes(name) || name.includes(n)); }) : [];
  },
  supplierProducts: (matchedId: string, entity: string) => store.products.filter((product) => product.current_entity_id === entity && (product.supplier_id === matchedId || store.itemMasters.find((item) => item.id === product.item_master_id)?.supplier_id === matchedId)),
  supplierOptions: () => store.parties.filter((x) => ["supplier", "manufacturer"].includes(x.party_type)),
};

const ids = (rows: { id: string }[]) => rows.map((r) => r.id);
// Lines are compared as saved (drafts are JSON), so absent and undefined fields are equivalent.
const withoutId = <T extends { id?: unknown }>(line: T) => JSON.parse(JSON.stringify({ ...line, id: undefined }));
const doc = (party: string, codes: string[]): VoucherDocument => ({
  id: "doc", form: "pe", h: { party, supplier_name: parties.find((p) => p.id === party)?.name || "Unknown supplier", company_entity_id: "branch-a" },
  lines: codes.map((code, i) => ({ id: `l${i}`, pid: "", name: `Line ${code}`, code: "", supplierCode: code, qty: 1, rate: 100, unit: "pcs", gst: 5 })),
  conf: {}, history: [],
}) as VoucherDocument;

async function assertParity(source: PurchaseSource, label: string) {
  assert.equal(source.businessId, "group", `${label}: business ID keeps draft keys stable`);
  assert.equal(source.userId, "user");
  assert.equal(source.activeEntityId, "branch-a");
  assert.equal(source.locationName("loc-a"), "Branch A · Godown");
  for (const gstin of ["24ABCDE1234F1Z5", " 24abcde1234f1z5 ", "24TWINS0000F1Z1", "24NOTKNOWN000Z0"])
    assert.deepEqual(ids(await source.suppliersByGstin(gstin)), ids(reference.suppliersByGstin(gstin)), `${label}: GSTIN ${gstin}`);
  for (const name of ["Kalpnaa Handicraft Sarees LLP", "KALPNAA", "Rani", "Twin Mills Unit 2 Surat", "Nobody", "Rani Karigar"])
    assert.deepEqual(ids(await source.suppliersByName(normalizeSupplierName(name))), ids(reference.suppliersByName(name)), `${label}: name ${name}`);
  assert.deepEqual(ids(source.supplierOptions()), ids(reference.supplierOptions()), `${label}: supplier options`);
  for (const [supplier, entity] of [["sup-kalpna", "branch-a"], ["sup-kalpna", "branch-b"], ["sup-rani", "branch-a"], ["sup-none", "branch-a"]]) {
    await source.prepareSupplier(supplier, entity);
    const got = source.supplierProducts(supplier, entity), want = reference.supplierProducts(supplier, entity);
    assert.deepEqual(ids(got), ids(want), `${label}: products ${supplier}@${entity}`);
    for (const line of [{ supplierCode: "KS-101", description: "Ikat" }, { supplierCode: "KS-208", description: "Banarasi" }, { supplierCode: "KS-300", description: "Tussar" }, { supplierCode: "", description: "Rani Set" }]) {
      const a = matchPurchaseLine(line, got), b = matchPurchaseLine(line, want);
      assert.deepEqual([a.status, a.product?.id], [b.status, b.product?.id], `${label}: match ${line.supplierCode}@${supplier}`);
    }
    for (const p of want)
      assert.deepEqual(withoutId(source.purchaseLine(p)), withoutId(productLine(store, p, "pe")), `${label}: line ${p.id}`);
    for (const p of want)
      assert.equal(source.itemMasterFabric(p.item_master_id), store.itemMasters.find((item) => item.id === p.item_master_id)?.fabric || undefined, `${label}: fabric ${p.id}`);
  }
  for (const [party, codes] of [["sup-kalpna", ["KS-101", "KS-208", "KS-300", "NEW-1", "NEW-1", "KS-999"]], ["sup-rani", ["RT-1", "RT-2"]], ["", ["X-1", "X-1"]]] as const) {
    if (party) await source.prepareSupplier(party, "branch-a");
    const got = doc(party, [...codes]), want = structuredClone(got);
    source.mapItems(got);
    mapPurchaseItems(want, store);
    assert.deepEqual(got.lines, want.lines, `${label}: mapped ${party || "no supplier"} ${codes.join(",")}`);
  }
}

async function main() {
  // The fixture exercises the derivation it relies on (guards against a vacuous harness).
  assert(settled.itemMasters.length >= 4, "Item Masters are derived from purchase history");
  assert(settled.products.find((p) => p.id === "p-via-line")?.item_master_id, "A product links to a derived Item Master");
  assert.deepEqual(ids(reference.suppliersByGstin("24TWINS0000F1Z1")), ["sup-dup-1", "sup-dup-2"]);
  assert(reference.supplierProducts("sup-kalpna", "branch-a").some((p) => p.id === "p-via-line"), "Products reach a supplier through its Item Master");
  assert(reference.supplierProducts("sup-kalpna", "branch-a").some((p) => p.id === "p-archived"));

  await assertParity(storePurchaseSource(store), "store source");
  await assertParity(serverSource(), "server source");
  console.log("PASS purchase source: store and server sources match the pre-refactor expressions (GSTIN/name matching, supplier products incl. Item Master links, line defaults, fabric, code mapping with and without a supplier)");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
