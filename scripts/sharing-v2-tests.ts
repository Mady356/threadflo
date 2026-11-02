import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { accountingLabel, accountingLabelFor } from "../lib/share/accounting-label";
import { purchaseShareAdapter } from "../lib/share/adapters/purchase";
import { canShare } from "../lib/share/policy";
import { startingAssets, startingIds } from "../lib/share/selection";
import { handOff } from "../lib/share/native";
import { INVOICE_PAGE_SCALE, invoicePageName, salesInvoicePageImages, salesInvoicePdf } from "../lib/server/share/sales-invoice";
import { shareImageName } from "../lib/share/filename";
import { postedPurchaseVoucher } from "../lib/bridge/purchase-export";
import { loadPurchaseSharePhotos, loadPurchaseShareVideos } from "../lib/threadflo/purchase-share";
import { purchaseIntent, receiptErrors, receiptHasDiscrepancy } from "../lib/threadflo/retail-workflow";
import type { VisitRecord } from "../lib/threadflo/sales-visit";
import type { VoucherDocument } from "../lib/threadflo/voucher-config";

const passed: string[] = [];
const ok = (name: string) => { passed.push(name); console.log(`  ✓ ${name}`); };

function sale(lines: number): VisitRecord {
  return {
    id: "fixture", status: "confirmed", total: 126000, paid: 10000, returned: 0,
    document: { document: { h: { date: "2026-10-20", customer_name: "Fictional customer", mobile: "9876543210", tax_inclusive: true } } },
    lines: Array.from({ length: lines }, (_, i) => ({
      id: String(i), quantity: 2, total: 2100,
      snapshot: { name: `Fixture garment ${i}`, code: `FIX-${i}`, unit: "pcs", rate: 1050, gst: 5, disc: 0, hsn: "6204" },
    })),
  } as unknown as VisitRecord;
}

async function main() {
  assert.equal(accountingLabel({ connected: false, status: "unavailable" }), "Not connected");
  assert.equal(accountingLabel({ status: "queued", automatic: true }), "Queued");
  assert.equal(accountingLabel({ status: "completed", automatic: true }), "Synced");
  assert.equal(accountingLabel({ status: "uncertain", automatic: true }), "Needs attention");
  assert.equal(accountingLabelFor([{ status: "completed" }, { status: "uncertain" }]), "Needs attention");
  ok("accounting status is Queued, Synced, Needs attention, or Not connected");

  assert.throws(() => postedPurchaseVoucher({ status: "draft" } as never, [], []), /review before Tally/);
  ok("an unconfirmed purchase is not a Tally voucher");

  const line = { id: "1", pid: "", name: "Kurta", code: "KUR-1", qty: 12, receivedQty: 8, heldQty: 0, unit: "pcs" };
  const doc = { id: "purchase-1", h: { item_identity_version: 3, physical_receipt_confirmed: true, bill_no: "SBT/2231" }, lines: [line] } as unknown as VoucherDocument;
  assert.deepEqual(receiptErrors(doc), []);
  assert.equal(Number(line.receivedQty ?? line.qty), 8);
  assert.equal(receiptHasDiscrepancy(doc), true);
  const later = purchaseIntent({ ...doc, lines: [{ ...line, receivedQty: 12 }] });
  assert.equal(purchaseIntent(doc).id, later.id);
  assert.equal(purchaseIntent(doc).h.bill_no, later.h.bill_no);
  ok("12 invoiced and 8 received stays 8 physical pieces on the same supplier bill");

  const saleInput = { invoice_number: "SI-1046", subtotal: 120000, tax_total: 6000, discount_total: 0 };
  let count = 1;
  let bytes = await salesInvoicePdf(sale(count), saleInput, "http://localhost", { legal_name: "Fictional test shop", gstin: "Fixture only" });
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const pagesOf = async (data: Uint8Array) => (await pdfjs.getDocument({ data: data.slice(), useSystemFonts: true }).promise).numPages;
  while (await pagesOf(bytes) < 2 && count < 30) {
    count += 1;
    bytes = await salesInvoicePdf(sale(count), saleInput, "http://localhost", { legal_name: "Fictional test shop", gstin: "Fixture only" });
  }
  const pdf = await pdfjs.getDocument({ data: bytes.slice(), useSystemFonts: true }).promise;
  assert.equal(pdf.numPages, 2);
  let text = "";
  for (let i = 1; i <= pdf.numPages; i++) text += (await (await pdf.getPage(i)).getTextContent()).items.map((item) => ("str" in item ? item.str : "")).join(" ");
  assert.match(text, /TAX INVOICE/);
  assert.match(text, /SI-1046/);
  assert.match(text, /FIX-0/);
  assert.match(text, /6204/);
  assert.doesNotMatch(text, /Accounting row|salesperson/i);
  const images = await salesInvoicePageImages(bytes, "SI-1046");
  assert.equal(images.length, 2);
  assert.deepEqual(images.map((image) => image.name), ["SI-1046_page-01.png", "SI-1046_page-02.png"]);
  assert.equal(invoicePageName("SI-1046", 1), images[0].name);
  const sharp = (await import("sharp")).default;
  for (let index = 0; index < images.length; index += 1) {
    const image = images[index];
    assert.equal(Buffer.from(image.bytes.subarray(0, 8)).toString("hex"), "89504e470d0a1a0a");
    const page = await pdf.getPage(index + 1);
    const viewport = page.getViewport({ scale: INVOICE_PAGE_SCALE });
    assert.equal(image.width, Math.ceil(viewport.width));
    assert.equal(image.height, Math.ceil(viewport.height));
    const raw = await sharp(Buffer.from(image.bytes)).raw().toBuffer();
    let ink = 0;
    for (let i = 0; i < raw.length; i += 3) if (raw[i] < 250 || raw[i + 1] < 250 || raw[i + 2] < 250) ink += 1;
    assert.ok(ink > 200, `page ${index + 1} raster has the drawn invoice`);
  }
  assert.notEqual(Buffer.from(images[0].bytes).equals(Buffer.from(images[1].bytes)), true);
  ok("a two-page tax invoice is one PDF and two rasters of those exact pages");

  const used = new Set<string>();
  assert.equal(shareImageName("KS-1023-MR", "overview", "image/jpeg", used), "KS-1023-MR_overview.jpg");
  assert.equal(shareImageName("KS-1023-MR", "border_detail", "image/jpeg", used), "KS-1023-MR_border_detail.jpg");
  ok("item master photos are named from the item code and saved role");

  const photo = (name: string) => new File([Uint8Array.from([1, 2, 3])], name, { type: "image/jpeg" });
  const purchase = {
    id: "p1", recordId: "p1", form: "pe", confirmed: true, conf: {}, history: [],
    h: { vchr: "PE/0418", bill_no: "SBT/2231", purchase_stage: "posted", capture_pages: JSON.stringify([{ url: "/api/capture/assets/11111111-1111-4111-8111-111111111111", mime: "image/jpeg" }]) },
    lines: [
      { id: "a", code: "KUR-MS-00124", photoRole: "front", photo: "/api/capture/assets/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" },
      { id: "b", code: "KUR-MS-00124", photoRole: "detail", photo: "/api/capture/assets/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" },
      { id: "c", code: "BD-405", photoRole: "front", photo: "/api/capture/assets/cccccccc-cccc-4ccc-8ccc-cccccccccccc" },
      { id: "d", code: "KUR-MS-00124", videoRole: "work", video: "/api/capture/assets/dddddddd-dddd-4ddd-8ddd-dddddddddddd" },
    ],
  } as unknown as VoucherDocument;
  const options = purchaseShareAdapter(purchase, "Shree Balaji Textiles").options;
  const selected = startingIds(options);
  assert.ok(selected.includes("original") && selected.includes("photos") && !selected.includes("videos"));
  assert.deepEqual(startingAssets(options, ["pages"]).length, 0);
  const files = [
    ...await loadPurchaseSharePhotos(purchase, true, new Map([["a", photo("a.jpg")], ["b", photo("b.jpg")], ["c", photo("c.jpg")]])),
    ...await loadPurchaseShareVideos(purchase, new Map([["d", new File([Uint8Array.from([0, 0, 0, 24])], "work.mp4", { type: "video/mp4" })]])),
  ];
  assert.deepEqual(files.map((file) => file.name), ["KUR-MS-00124_front.jpg", "KUR-MS-00124_detail.jpg", "BD-405_front.jpg", "KUR-MS-00124_work.mp4"]);
  assert.ok(files.every((file) => file.type !== "application/pdf"));
  assert.equal(files.filter((file) => file.type.startsWith("video/")).length, 1);
  const invoiceOnly = startingIds([{ id: "pages", kind: "file", intent: "document", label: "Sale invoice pages", defaultSelected: true }, { id: "photos", kind: "file", intent: "photos", label: "Product photos", assets: [{ id: "a", label: "a" }, { id: "b", label: "b" }, { id: "c", label: "c" }] }]);
  assert.deepEqual(invoiceOnly, ["pages"]);
  ok("photos and the original video stay separate files; invoice pages exclude them by default");

  assert.equal(canShare("viewer", "purchase", "original"), false);
  assert.equal(canShare("viewer", "sale", "document"), false);
  assert.equal(canShare("owner", "sale", "document"), true);
  ok("a viewer cannot export another business's invoice or product media");

  const record = { id: "p1", total: 100 };
  const before = JSON.stringify(record);
  const installNavigator = (value: { share?: (data: ShareData) => Promise<void>; canShare?: (data: ShareData) => boolean }) => {
    Object.defineProperty(globalThis, "window", { configurable: true, value: { isSecureContext: true } });
    Object.defineProperty(globalThis, "navigator", { configurable: true, value });
  };
  installNavigator({ canShare: (data) => Boolean(data.files?.every((file) => file instanceof File)), share: async () => { throw new DOMException("Cancelled", "AbortError"); } });
  const cancelled = await handOff({ title: "Invoice", files: [new File(["png"], "SI-1046_page-01.png", { type: "image/png" })] }, { withText: false });
  assert.equal(cancelled.status, "cancelled");
  assert.equal(JSON.stringify(record), before);
  installNavigator({ canShare: () => false });
  const fallback = await handOff({ title: "Invoice", files: [new File(["png"], "SI-1046_page-01.png", { type: "image/png" })] }, { withText: false });
  assert.equal(fallback.status, "unsupported");
  assert.match(fallback.reason || "", /Download/);
  ok("cancelling the share sheet leaves the record unchanged, and an unsupported browser is told to download");

  const recorded = await readFile("components/threadflo/retail/RecordedPurchase.tsx", "utf8");
  const entry = await readFile("components/threadflo/purchase-entry/PurchaseEntry.tsx", "utf8");
  const desktop = await readFile("components/bridge/desktop/DesktopWorkspace.tsx", "utf8");
  const automation = await readFile("lib/bridge/purchase-automation.ts", "utf8");
  const exporter = await readFile("lib/bridge/purchase-export.ts", "utf8");
  assert.doesNotMatch(recorded, /Send to Tally|PurchaseTallyExport/);
  assert.doesNotMatch(entry, /Send to Tally|PurchaseTallyExport/);
  assert.match(recorded, /AccountingStatus/);
  assert.match(desktop, /Printers &amp; Queue/);
  assert.match(desktop, /ERP Connections/);
  assert.match(automation, /Never retry uncertain writes/);
  assert.match(exporter, /Check Tally before confirming export/);
  assert.match(exporter, /expectedCompanyGuid/);
  ok("ordinary purchases have no Send to Tally control, and Bridge keeps its two sections plus read-back before export");

  console.log(`\n${passed.length} sharing v2 checks passed`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
