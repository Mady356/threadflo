const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const sharp = require("sharp");
const { expect } = require("@playwright/test");

async function checkCapturedPurchase({
  base,
  branch,
  location,
  supplier,
  actor,
  auth,
  page,
  context,
  capture,
  db,
}) {
  const doc = {
    id: randomUUID(),
    form: "pe",
    conf: {},
    history: [],
    lines: [],
    h: {
      item_identity_version: 3,
      purchase_receiving_version: 1,
      company_entity_id: branch,
      godown: location,
      party: supplier,
      supplier_name: "Example Textiles",
      purchase_supplier_state: "matched",
      purchase_manual_entry: true,
      date: "2026-11-02",
    },
  };
  const key = `threadflo:draft:v1:${actor.businessId}:${actor.id}:${branch}:pe:${doc.id}`;
  async function persist() {
    const reply = await context.request.put(
      base + "/api/visual-decomposition/draft",
      { data: { key, businessId: actor.businessId, savedAt: Date.now(), doc } },
    );
    assert(reply.ok(), "Persist scoped purchase draft: " + reply.status());
  }
  await persist();
  const original = await sharp(
    Buffer.from(
      '<svg width="700" height="520" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="white"/><g fill="#232338" font-family="sans-serif" font-size="24"><text x="36" y="65">Example Textiles · EX-1042</text><text x="36" y="125">Article CK-18 · 12 pcs at Rs 500 / pc</text><text x="36" y="185">Discount 0% · GST 5% · Total Rs 6,300</text></g></svg>',
    ),
  )
    .png()
    .toBuffer();
  const reservation = await context.request.post(base + "/api/capture/assets", {
    data: {
      entity: branch,
      mode: "invoice",
      targetType: "draft",
      targetId: doc.id,
      size: original.length,
      mime: "image/png",
      method: "upload",
    },
  });
  assert(
    reservation.ok(),
    "Reserve original invoice page: " + reservation.status(),
  );
  const session = await reservation.json();
  const upload = await auth.storage
    .from(session.bucket)
    .uploadToSignedUrl(session.path, session.token, original, {
      contentType: "image/png",
    });
  assert.ifError(upload.error);
  const sourceUrl = "/api/capture/assets/" + session.id;
  assert((await context.request.post(base + sourceUrl, { data: {} })).ok());
  doc.sourceUrl = sourceUrl;
  doc.source = "photo";
  doc.h.capture_pages = JSON.stringify([
    {
      id: session.id,
      url: sourceUrl,
      pageId: session.pageId,
      version: session.version,
      mime: "image/png",
    },
  ]);
  // The local provider result is deterministic; the app applies it through its normal review action.
  doc.h.pending_invoice_reading = JSON.stringify({
    document_reference: randomUUID(),
    supplier_name: "Example Textiles",
    gstin_supplier: "19ABCDE1234F1Z5",
    invoice_number: "EX-1042",
    invoice_date: "2026-11-02",
    total: 6300,
    source_manifest: [{ asset_id: session.id, page_number: 1 }],
    line_items: [
      {
        raw_description: "Article CK-18",
        supplier_code: "CK-18",
        line_type: "product",
        quantity: 12,
        unit: "pcs",
        rate: 500,
        discount_percent: 0,
        hsn_code: null,
        gst_rate: 5,
        page_number: 1,
      },
    ],
  });
  await persist();
  await page.goto(base + "/purchase/purchase-entry?draft=" + doc.id);
  const button = (scope, name) =>
    scope.getByRole("button", { name, exact: true });
  await button(page, "Apply new reading").click();
  const open = button(page, "Captured details");
  await open.click();
  const detail = page.getByRole("dialog", {
    name: "Captured details",
    exact: true,
  });
  await expect(detail.locator("dd")).toHaveText([
    "12 pcs",
    "₹500 / pc",
    "0%",
    "—",
    "5%",
  ]);
  await expect(detail.locator(".purchase-captured-content")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await capture("2877:32469", button(detail, "Done"));
  const edit = button(detail, "Edit purchase details");
  await edit.click();
  const sheet = page.getByRole("dialog", {
    name: "Invoice item · CK-18",
    exact: true,
  });
  const rate = sheet.getByRole("textbox", {
    name: "Purchase rate · ₹ / pc",
    exact: true,
  });
  const qty = sheet.getByRole("textbox", {
    name: "Quantity · pcs",
    exact: true,
  });
  await expect(rate).toHaveValue("500");
  await capture("2877:59078", rate, sheet);
  await rate.fill("650");
  await button(sheet, "Cancel").click();
  await edit.click();
  await expect(rate).toHaveValue("500");
  await qty.fill("0");
  await button(sheet, "Save changes").click();
  await expect(sheet.getByRole("alert")).toContainText("positive quantity");
  await qty.fill("12");
  await rate.fill("510");
  await sheet.getByRole("textbox", { name: "HSN", exact: true }).fill("6205");
  await button(sheet, "Save changes").click();
  await expect(detail).toHaveCount(0);
  await expect(page.locator(".purchase-product-card")).toContainText("₹510");
  await button(page, "Save draft").click();
  await expect(page).toHaveURL(base + "/purchase", { timeout: 30000 });
  await page.goto(base + "/purchase/purchase-entry?draft=" + doc.id);
  await open.click();
  await expect(detail.locator("dd")).toHaveText([
    "12 pcs",
    "₹500 / pc",
    "0%",
    "—",
    "5%",
  ]);
  await edit.click();
  await expect(rate).toHaveValue("510");
  await expect(
    sheet.getByRole("textbox", { name: "HSN", exact: true }),
  ).toHaveValue("6205");
  await button(sheet, "Cancel").click();
  await button(detail, "Done").click();
  assert.deepEqual(
    await (await context.request.get(base + sourceUrl)).body(),
    original,
  );
  assert.equal(
    (
      await db.query(
        "select count(*)::int as n from inventory_units where company_entity_id=$1",
        [branch],
      )
    ).rows[0].n,
    0,
  );
}
module.exports = { checkCapturedPurchase };
