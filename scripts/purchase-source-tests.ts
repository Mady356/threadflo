import assert from "node:assert/strict";
import { storePurchaseSource, normalizeSupplierName, type PurchaseSource } from "../lib/threadflo/purchase-source";
import { mapPurchaseItems } from "../lib/threadflo/purchase-matching";
import { productLine, type Store } from "../lib/threadflo/data";
import { matchPurchaseLine } from "../lib/intelligence/match";
import type { VoucherDocument } from "../lib/threadflo/voucher-config";

/**
 * Parity harness for Purchase Entry's data source. "reference" functions are the
 * pre-refactor inline expressions from VoucherForm/PurchaseEntry, verbatim; every
 * source implementation must give the same answers on the same business data.
 */
const at = "2026-10-11T00:00:00Z";
const party = (id: string, name: string, party_type: string, gstin?: string) =>
  ({ id, name, party_type, gstin: gstin ?? null, notes: "", created_at: at }) as Store["parties"][number];
const product = (id: string, title: string, extra: Partial<Store["products"][number]>) =>
  ({ id, title, product_type: "finished", category: "Saree", status: "active", origin_entity_id: "branch-a", current_entity_id: "branch-a", created_at: at, updated_at: at, color_note: "", price_band: "", ...extra }) as Store["products"][number];
const master = (id: string, extra: Record<string, unknown>) =>
  ({ id, business_id: "group", item_name: id, item_type: "finished", category: "Saree", reorderable: false, status: "active", created_at: at, updated_at: at, ...extra }) as Store["itemMasters"][number];

const parties = [
  party("sup-kalpna", "Kalpnaa Handicraft Sarees LLP", "supplier", "24ABCDE1234F1Z5"),
  party("sup-rani", "Rani Textiles", "manufacturer", "24RANIT1234F1Z9"),
  party("sup-dup-1", "Twin Mills", "supplier", "24TWINS0000F1Z1"),
  party("sup-dup-2", "Twin Mills Unit 2", "supplier", "24TWINS0000F1Z1"),
  party("cust-kalpna", "Kalpnaa Customer", "customer", "24ABCDE1234F1Z5"),
  party("karigar", "Rani Karigar", "karigar"),
];
const itemMasters = [
  master("im-ks", { supplier_id: "sup-kalpna", supplier_item_code: "KS-208", business_item_code: "KHSL-SAR-208", fabric: "Silk", default_unit: "pcs", hsn_sac: "5007", last_purchase_rate: 3100 }),
  master("im-rani", { supplier_id: "sup-rani", supplier_item_code: "RT-1", fabric: "Cotton" }),
];
const products = [
  product("p-direct", "Ikat Saree", { supplier_id: "sup-kalpna", supplier_item_code: "KS-101", business_product_code: "KHSL-SAR-101" }),
  product("p-via-master", "Banarasi Saree", { item_master_id: "im-ks", business_product_code: "KHSL-SAR-208", supplier_id: "sup-kalpna" }),
  product("p-other-branch", "Ikat Saree B", { supplier_id: "sup-kalpna", current_entity_id: "branch-b", supplier_item_code: "KS-101" }),
  product("p-archived", "Old Saree", { supplier_id: "sup-kalpna", supplier_item_code: "KS-999", status: "archived" }),
  product("p-rani", "Rani Set", { item_master_id: "im-rani", supplier_id: "sup-rani" }),
];
const store = {
  operationalHydrated: true, purchaseBranchesLoaded: true, operationalLoadError: "", retryOperationalLoad: () => undefined,
  businessGroup: { id: "group", name: "Fixture" }, activeUser: { id: "user", name: "Operator" }, isSyntheticDemo: false,
  activeEntityId: "branch-a", setActiveEntityId: () => undefined,
  companyEntities: [{ id: "branch-a", name: "Branch A", gstin: "24AAAAA0000A1Z5" }], locations: [{ id: "loc-a", company_entity_id: "branch-a", name: "Godown", location_type: "godown" }],
  parties, products, itemMasters,
  getCurrentProductVersion: () => null, inventoryUnits: [{ product_id: "p-direct", cost_price: 2500 }],
  purchaseLines: [{ product_id: "p-via-master", gst_rate: 5 }], saleLines: [], media: [],
} as unknown as Store;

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
const withoutId = <T extends { id?: unknown }>(line: T) => ({ ...line, id: undefined });
const doc = (party: string, codes: string[]): VoucherDocument => ({
  id: "doc", form: "pe", h: { party, supplier_name: parties.find((p) => p.id === party)?.name || "Unknown", company_entity_id: "branch-a" },
  lines: codes.map((code, i) => ({ id: `l${i}`, pid: "", name: `Line ${code}`, code: "", supplierCode: code, qty: 1, rate: 100, unit: "pcs", gst: 5 })),
  conf: {}, history: [],
}) as VoucherDocument;

export async function assertParity(source: PurchaseSource, label: string) {
  assert.equal(source.businessId, "group", `${label}: business ID keeps draft keys stable`);
  assert.equal(source.userId, "user");
  assert.equal(source.activeEntityId, "branch-a");
  for (const gstin of ["24ABCDE1234F1Z5", " 24abcde1234f1z5 ", "24TWINS0000F1Z1", "24NOTKNOWN000Z0"])
    assert.deepEqual(ids(await source.suppliersByGstin(gstin)), ids(reference.suppliersByGstin(gstin)), `${label}: GSTIN ${gstin}`);
  for (const name of ["Kalpnaa Handicraft Sarees LLP", "KALPNAA", "Rani", "Twin Mills Unit 2 Surat", "Nobody", "Rani Karigar"])
    assert.deepEqual(ids(await source.suppliersByName(normalizeSupplierName(name))), ids(reference.suppliersByName(name)), `${label}: name ${name}`);
  assert.deepEqual(ids(source.supplierOptions()), ids(reference.supplierOptions()), `${label}: supplier options`);
  for (const [supplier, entity] of [["sup-kalpna", "branch-a"], ["sup-kalpna", "branch-b"], ["sup-rani", "branch-a"], ["sup-none", "branch-a"]]) {
    await source.prepareSupplier(supplier, entity);
    const got = source.supplierProducts(supplier, entity), want = reference.supplierProducts(supplier, entity);
    assert.deepEqual(ids(got), ids(want), `${label}: products ${supplier}@${entity}`);
    for (const line of [{ supplierCode: "KS-101", description: "Ikat" }, { supplierCode: "KS-208", description: "Banarasi" }, { supplierCode: "", description: "Rani Set" }])
      assert.deepEqual(matchPurchaseLine(line, got).status, matchPurchaseLine(line, want).status, `${label}: match ${line.supplierCode}`);
  }
  await source.prepareSupplier("sup-kalpna", "branch-a");
  for (const p of store.products.filter((p) => p.current_entity_id === "branch-a" && p.supplier_id === "sup-kalpna"))
    assert.deepEqual(withoutId(source.purchaseLine(p)), withoutId(productLine(store, p, "pe")), `${label}: line ${p.id}`);
  assert.equal(source.itemMasterFabric("im-ks"), "Silk");
  assert.equal(source.itemMasterFabric("missing"), undefined);
  for (const codes of [["KS-101", "KS-208", "NEW-1", "NEW-1", "KS-999"], [""]]) {
    const got = doc("sup-kalpna", codes), want = structuredClone(got);
    source.mapItems(got);
    mapPurchaseItems(want, store);
    assert.deepEqual(got.lines, want.lines, `${label}: mapped ${codes.join(",")}`);
  }
}

async function main() {
  await assertParity(storePurchaseSource(store), "store source");
  // The reference really distinguishes cases (guards against a vacuous harness).
  assert.deepEqual(ids(reference.suppliersByGstin("24TWINS0000F1Z1")), ["sup-dup-1", "sup-dup-2"]);
  assert.deepEqual(ids(reference.supplierProducts("sup-kalpna", "branch-a")), ["p-direct", "p-via-master", "p-archived"]);
  console.log("PASS purchase source: store adapter matches pre-refactor supplier/GSTIN/name matching, supplier products, line defaults and code mapping");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
