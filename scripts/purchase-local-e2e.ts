import { purchaseLocalOrigin, purchaseLocalStatus } from "./purchase-local-target.mjs";
/** Full-stack acceptance: actual browser → authenticated APIs → local Supabase
 * Auth/Postgres/private Storage → response UI. No request interception/mocks. */
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { chromium, expect as baseExpect, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { purchaseAdjustment } from "../lib/threadflo/purchase-adjustment";
import { purchaseReturnValue } from "../lib/threadflo/purchase-return-basis";
import type { VoucherDocument } from "../lib/threadflo/voucher-config";
import { productLabelV1 } from "../lib/bridge/labels";

const expect=baseExpect.configure({timeout:30000});
let acceptanceStage = "local setup";
async function main() {
  const status = purchaseLocalStatus();
  const base = purchaseLocalOrigin(),
    output = process.env.PURCHASE_LOCAL_E2E_OUTPUT || "docs/implementation/evidence/purchase/runtime";
  await mkdir(output, { recursive: true });
  const admin = createClient(status.API_URL, status.SERVICE_ROLE_KEY, {
      auth: { persistSession: false },
    }),
    db = new Client({ connectionString: status.DB_URL });
  await db.connect();
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  try {
    const ctx = await browser.newContext({
        viewport: { width: 390, height: 844 },
        reducedMotion: "reduce",
      }),
      page = await ctx.newPage(),
      errors: string[] = [],
      consoleErrors: string[] = [],
      failedResponses: { method: string; path: string; status: number; stage: string }[] = [];
    // Browser API requests also include cold local compilation and GoTrue checks.
    ctx.setDefaultTimeout(120000);
    const provenanceOutput = output;
    await mkdir(provenanceOutput, { recursive: true });
    const { installPurchaseEvidence } = createRequire(import.meta.url)("./purchase-browser-evidence.cjs") as {
      installPurchaseEvidence: (page: Page, options: { out: string; fixtureIdentity: string }) => void;
    };
    installPurchaseEvidence(page, {
      out: provenanceOutput,
      fixtureIdentity: "Actual isolated local Auth/Postgres/private Storage with fictional data; no substituted API responses",
    });
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text().split("\n")[0]);
    });
    page.on("response", (response) => {
      if (response.status() >= 400) {
        failedResponses.push({ method: response.request().method(), path: new URL(response.url()).pathname, status: response.status(), stage: acceptanceStage });
      }
    });
    // Refuse unrelated networks without substituting any local API response.
    await page.route("**/*", (route) => {
      const u = new URL(route.request().url());
      return ["127.0.0.1", "localhost"].includes(u.hostname) ||
        ["data:", "blob:"].includes(u.protocol)
        ? route.continue()
        : route.abort("blockedbyclient");
    });
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(120000);
    acceptanceStage = "fresh browser login";
    await page.goto(`${base}/login`);
    // Optimized SSR paints the form before its client handlers are ready. Do
    // not type into that static markup and lose the values during hydration.
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: "Show password", exact: true }).click();
    await expect(page.locator('input[autocomplete="current-password"]')).toHaveAttribute("type", "text");
    await page.getByRole("button", { name: "Hide password", exact: true }).click();
    await page
      .getByRole("textbox", { name: "Email", exact: true })
      .fill("owner@purchase.threadflo.test");
    await page
      .getByLabel("Password", { exact: false })
      .first()
      .fill("LocalPurchaseReview-2026!");
    const dismiss = page.getByRole("button", {
      name: "Dismiss install prompt",
    });
    if (await dismiss.isVisible()) await dismiss.click();
    await page.getByRole("button", { name: "Log in", exact: true }).click();
    await page.waitForURL((url) => !url.pathname.startsWith("/login"));
    const json = async (response: any) => {
      const body = await response.json();
      assert(response.ok(), `${response.status()} ${JSON.stringify(body)}`);
      return body;
    };
    const get = (path: string) => ctx.request.get(base + path).then(json),
      post = (path: string, data: any) =>
        ctx.request.post(base + path, { data, timeout: 120000 }).then(json);
    const me = await get("/api/auth/me"),
      boot = await get("/api/workspace/bootstrap"),
      entity = boot.activeEntityId || boot.entities[0].id,
      main = boot.locations.find((l: any) => l.company_entity_id === entity).id;
    const user = me.user;
    assert(user?.id && user.businessId, "Actual authenticated owner");
    assert.equal(user.businessName, "Local Purchase Review · Fictional");
    acceptanceStage = "supplier creation, duplicate detection and exact replay";
    const supplierToken = randomUUID().replaceAll("-", "").toUpperCase();
    const newSupplier = {
      id: randomUUID(),
      kind: "supplier",
      name: `Local supplier creation ${supplierToken} · Fictional`,
      gstin: `19${supplierToken.slice(0, 10)}1Z5`,
      phone: "9000000000",
      address: "Fictional local acceptance address",
    };
    const createdSupplier = await post("/api/purchase-invoices/masters", newSupplier);
    assert.equal(createdSupplier.id, newSupplier.id);
    assert.equal(createdSupplier.name, newSupplier.name);
    assert.equal(createdSupplier.gstin, newSupplier.gstin);
    assert.deepEqual(
      await post("/api/purchase-invoices/masters", newSupplier),
      createdSupplier,
      "An exact retry keeps the original supplier identity",
    );
    assert.deepEqual(
      await post("/api/purchase-invoices/masters", {
        ...newSupplier,
        id: newSupplier.id.toUpperCase(),
      }),
      createdSupplier,
      "An uppercase UUID retry resolves the same canonical supplier identity",
    );
    assert.equal(
      (
        await ctx.request.post(base + "/api/purchase-invoices/masters", {
          data: { ...newSupplier, id: "0".repeat(36) },
        })
      ).status(),
      400,
      "A malformed 36-character request identity is rejected before the RPC",
    );
    const historicalSupplierId = randomUUID();
    await db.query(
      "insert into external_parties(id,business_group_id,name,party_type,gstin,phone,location,metadata) select $1,business_group_id,name,party_type,gstin,phone,location,metadata from external_parties where id=$2",
      [historicalSupplierId, newSupplier.id],
    );
    assert.deepEqual(
      await post("/api/purchase-invoices/masters", newSupplier),
      createdSupplier,
      "Historical overlapping suppliers cannot block replay of the original exact request",
    );
    const rejectedSupplierIds: string[] = [];
    for (const duplicate of [
      { ...newSupplier, name: `${newSupplier.name} changed` },
      { ...newSupplier, id: randomUUID(), name: `${newSupplier.name} renamed` },
      { ...newSupplier, id: randomUUID(), gstin: "" },
    ]) {
      const rejected = await ctx.request.post(base + "/api/purchase-invoices/masters", {
        data: duplicate,
      });
      assert.equal(rejected.status(), 409);
      const rejectedBody = await rejected.json();
      assert.equal(typeof rejectedBody.error, "string");
      if (duplicate.id !== newSupplier.id) {
        assert.equal(rejectedBody.code, "supplier_duplicate");
        rejectedSupplierIds.push(duplicate.id);
      }
    }
    assert.deepEqual(
      (
        await db.query(
          "select id,name,gstin,phone,location from external_parties where id=$1 and business_group_id=$2",
          [newSupplier.id, user.businessId],
        )
      ).rows[0],
      createdSupplier,
      "Rejected duplicate requests never rewrite the existing supplier",
    );
    assert.equal(
      (
        await db.query("select id from external_parties where id=any($1::uuid[])", [
          rejectedSupplierIds,
        ])
      ).rowCount,
      0,
      "A different request ID cannot create another matching supplier",
    );
    const searchedSuppliers = await get(
      `/api/purchase-invoices/masters?kind=supplier&q=${encodeURIComponent(supplierToken)}`,
    );
    assert.deepEqual(
      searchedSuppliers.records.map((record: any) => record.id).sort(),
      [newSupplier.id, historicalSupplierId].sort(),
      "Historical ambiguity remains explicit; duplicate detection never merges saved suppliers",
    );
    const namedSuppliers = await get(
      `/api/purchase-invoices/masters?kind=supplier&q=${encodeURIComponent(newSupplier.name)}`,
    );
    assert.deepEqual(
      namedSuppliers.records.map((record: any) => record.id).sort(),
      [newSupplier.id, historicalSupplierId].sort(),
      "A supplier name containing punctuation remains searchable after duplicate recovery",
    );
    async function supplierCreateRace(requests: typeof newSupplier[]) {
      const results = await Promise.all(
        requests.map(async (request) => {
          const response = await ctx.request.post(base + "/api/purchase-invoices/masters", {
            data: request,
          });
          return { request, status: response.status(), body: await response.json() };
        }),
      );
      assert.deepEqual(results.map((result) => result.status).sort(), [200, 409]);
      const winner = results.find((result) => result.status === 200)!;
      const loser = results.find((result) => result.status === 409)!;
      assert.equal(winner.body.id, winner.request.id);
      assert.equal(loser.body.code, "supplier_duplicate");
      assert.deepEqual(
        await post("/api/purchase-invoices/masters", winner.request),
        winner.body,
        "A concurrent supplier winner replays the exact original identity",
      );
      assert.deepEqual(
        (
          await db.query("select id from external_parties where id=any($1::uuid[]) order by id", [
            requests.map((request) => request.id),
          ])
        ).rows,
        [{ id: winner.request.id }],
        "Concurrent requests create one supplier and leave no losing identity",
      );
    }
    const raceToken = randomUUID().replaceAll("-", "").toUpperCase();
    await supplierCreateRace([
      { ...newSupplier, id: randomUUID(), name: `Race supplier A ${raceToken}`, gstin: `19${raceToken.slice(0, 10)}1Z5` },
      { ...newSupplier, id: randomUUID(), name: `Race supplier B ${raceToken}`, gstin: `19${raceToken.slice(0, 10)}1Z5` },
    ]);
    await supplierCreateRace([
      { ...newSupplier, id: randomUUID(), name: `Name-only race ${raceToken}`, gstin: "" },
      { ...newSupplier, id: randomUUID(), name: `Name-only race ${raceToken}`, gstin: "" },
    ]);
    const supplier = (
      await db.query(
        "select id from external_parties where business_group_id=$1 and name='Example Textiles · Fictional'",
        [user.businessId],
      )
    ).rows[0].id;
    const article = `E2E-${randomUUID().slice(0, 8)}`;
    function doc(
      colour: string,
      qty: number,
      received: number,
    ): VoucherDocument {
      return {
        id: randomUUID(),
        form: "pe",
        h: {
          item_identity_version: 3,
          purchase_receiving_version: 1,
          company_entity_id: entity,
          godown: main,
          party: supplier,
          supplier_name: "Example Textiles · Fictional",
          purchase_supplier_state: "matched",
          bill_no: `LOCAL-E2E-${randomUUID().slice(0, 8)}`,
          date: "2026-11-20",
          purchase_manual_entry: true,
          physical_receipt_confirmed: true,
          tax_treatment: "cgst_sgst",
          reverse: false,
        },
        lines: [
          {
            id: randomUUID(),
            pid: "",
            name: "Local acceptance kurta",
            code: "",
            supplierCode: article,
            category: "kurta",
            qty,
            receivedQty: received,
            unit: "pcs",
            rate: 100,
            gst: 5,
            hsn: "6206",
            receiptPartitions: JSON.stringify([
              {
                id: "variant",
                colour,
                size: "M",
                quantity: received,
                location: main,
              },
            ]),
          },
        ],
        conf: {},
        history: [],
      };
    }
    async function save(d: VoucherDocument) {
      return json(
        await ctx.request.put(base + "/api/visual-decomposition/draft", {
          data: {
            key: `threadflo:draft:v1:${user.businessId}:${user.id}:${entity}:pe:${d.id}`,
            businessId: user.businessId,
            savedAt: Date.now(),
            doc: d,
          },
        }),
      );
    }
    acceptanceStage = "manual new-supplier form, selected identity and durable draft";
    const manualSupplier = {
      name: `Fictional Supplier ${randomUUID().slice(0, 8)}`,
      phone: "9000000000",
      address: "Fictional local address",
    };
    const manualDraft = doc("Blue", 1, 0);
    manualDraft.lines = [];
    Object.assign(manualDraft.h, {
      party: "", supplier_name: "", supplier_gstin: "", supplier_phone: "",
      supplier_address: "", bill_no: "", date: "", physical_receipt_confirmed: false,
    });
    delete manualDraft.h.purchase_supplier_state;
    const manualDraftKey = `threadflo:draft:v1:${user.businessId}:${user.id}:${entity}:pe:${manualDraft.id}`;
    const supplierFinancialSnapshot = async () => ({
      purchases: (await db.query("select * from purchase_entries where business_group_id=$1 order by id", [user.businessId])).rows,
      accounting: (await db.query("select * from accounting_transactions where business_group_id=$1 or company_entity_id=$2 order by id", [user.businessId, entity])).rows,
      stockUnits: (await db.query("select * from inventory_units where company_entity_id=$1 order by id", [entity])).rows,
      stockMovements: (await db.query("select * from inventory_movements where business_group_id=$1 or from_entity_id=$2 or to_entity_id=$2 order by id", [user.businessId, entity])).rows,
      payments: (await db.query("select * from purchase_payments where business_id=$1 order by id", [user.businessId])).rows,
      financialOutbox: (await db.query("select * from bridge_financial_outbox where business_id=$1 order by id", [user.businessId])).rows,
    });
    const beforeSupplierForm = await supplierFinancialSnapshot();
    await save(manualDraft);
    await page.goto(`${base}/purchase/purchase-entry?draft=${manualDraft.id}`);
    await expect(page.getByRole("heading", { name: "Purchase details", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Add invoice item", exact: true })).toBeDisabled();
    await page.getByRole("button", { name: "Choose supplier", exact: true }).click();
    await page.getByRole("button", { name: "+ Add new supplier", exact: true }).click();
    const supplierForm = page.getByRole("dialog", { name: "New supplier", exact: true });
    await expect(supplierForm).toBeVisible();
    await expect(supplierForm.getByRole("button", { name: "Save supplier", exact: true })).toBeDisabled();
    await supplierForm.getByRole("textbox", { name: "Supplier name", exact: true }).fill(manualSupplier.name);
    await supplierForm.getByRole("textbox", { name: "Phone", exact: true }).fill(manualSupplier.phone);
    await supplierForm.getByRole("textbox", { name: "Address", exact: true }).fill(manualSupplier.address);
    await expect(supplierForm.getByRole("textbox", { name: "GSTIN · if available", exact: true })).toHaveValue("");
    const registration = supplierForm.getByRole("checkbox", {name: /Supplier is unregistered/});
    await expect(registration).not.toBeChecked();
    await registration.check();
    await expect(supplierForm.getByLabel("GSTIN · if available", {exact: true})).toBeDisabled();
    await page.screenshot({ path: `${output}/local-manual-new-supplier-390.png` });
    await registration.uncheck();
    const supplierSaved = page.waitForResponse((response) => response.url().endsWith("/api/purchase-invoices/masters") && response.request().method() === "POST");
    await supplierForm.getByRole("button", { name: "Save supplier", exact: true }).click();
    const supplierResponse = await supplierSaved;
    const manualSupplierRequest = supplierResponse.request().postDataJSON();
    const manualSupplierRecord = await json(supplierResponse);
    const manualTax = (await db.query("select metadata->>'gstRegistration' as registration from external_parties where id=$1", [manualSupplierRecord.id])).rows[0];
    assert.equal(manualTax.registration, null, "A blank GSTIN does not infer registration");
    assert.equal(manualSupplierRecord.id, manualSupplierRequest.id);
    assert.equal(manualSupplierRecord.name, manualSupplier.name);
    assert.equal(manualSupplierRecord.gstin || "", "", "Missing GSTIN remains unknown");
    await expect(supplierForm).toHaveCount(0);
    const selectedSupplier = page.getByRole("button", { name: "Choose supplier", exact: true });
    await selectedSupplier.click();
    const supplierPicker = page.getByRole("dialog", { name: "Supplier", exact: true });
    await supplierPicker.getByLabel("Supplier name search").fill(manualSupplier.name);
    const savedSupplierRow = supplierPicker.getByRole("button", { name: new RegExp(manualSupplier.name) });
    await expect(savedSupplierRow).toBeVisible();
    await expect(supplierPicker.getByRole("button", { name: "Use selected supplier" })).toBeDisabled();
    await savedSupplierRow.click();
    await expect(savedSupplierRow).toHaveAttribute("aria-pressed", "true");
    await page.screenshot({path: output + "/manual-supplier-selected-row-390.png"});
    await supplierPicker.getByRole("button", { name: "Use selected supplier" }).click();
    await expect(selectedSupplier).toContainText(manualSupplier.name);
    await expect(page.getByRole("textbox", { name: "Invoice number", exact: true })).toHaveValue("");
    await expect(page.getByLabel("Invoice date", { exact: true })).toHaveValue("");
    await expect(page.getByRole("button", { name: "Add invoice item", exact: true })).toBeDisabled();
    await expect(page.getByText("Draft", { exact: true })).toHaveCount(0); // Later handoff D05 overrides copied 6054 status.
    await expect(page.getByText("Unregistered", { exact: true })).toHaveCount(0);
    await page.screenshot({ path: `${output}/local-manual-new-supplier-selected-390.png` });
    const readManualDraft = () => get(`/api/visual-decomposition/draft?key=${encodeURIComponent(manualDraftKey)}`);
    await expect.poll(async () => (await readManualDraft()).doc?.h?.party).toBe(manualSupplierRecord.id);
    const retainedManualDraft = (await readManualDraft()).doc as VoucherDocument;
    assert.equal(retainedManualDraft.h.supplier_name, manualSupplier.name);
    assert.equal(retainedManualDraft.h.supplier_phone, manualSupplier.phone);
    assert.equal(retainedManualDraft.h.supplier_address, manualSupplier.address);
    assert.equal(retainedManualDraft.h.purchase_supplier_state, "matched");
    assert.equal(retainedManualDraft.h.purchase_supplier_create_request, undefined);
    assert.equal(retainedManualDraft.lines.length, 0);
    const savedManualSupplier = (await db.query("select id,name,gstin,phone,location from external_parties where id=$1 and business_group_id=$2", [manualSupplierRecord.id, user.businessId])).rows;
    assert.deepEqual(savedManualSupplier, [{ id: manualSupplierRecord.id, name: manualSupplier.name, gstin: "", phone: manualSupplier.phone, location: manualSupplier.address }]);
    assert.deepEqual(await post("/api/purchase-invoices/masters", manualSupplierRequest), manualSupplierRecord, "A real form request exactly replays its original supplier identity");
    await page.reload();
    await expect(selectedSupplier).toContainText(manualSupplier.name);
    assert.equal((await readManualDraft()).doc.h.party, manualSupplierRecord.id);
    assert.deepEqual(await supplierFinancialSnapshot(), beforeSupplierForm, "Creating/selecting a supplier and restoring its draft does not record a Purchase, add stock, create accounting/payment rows or enqueue finance");
    acceptanceStage = "branch-scoped default receiving location selection and exact creation replay";
    await page.getByRole("button", { name: "Receiving location", exact: true }).click();
    const locationPicker = page.getByRole("dialog", { name: "Receiving location", exact: true });
    await page.screenshot({ path: `${output}/node-2389-6979-390.png` });
    const createdLocationName = `Fictional receiving ${randomUUID().slice(0,8)}`;
    await locationPicker.getByLabel("Location name", { exact: true }).fill(createdLocationName);
    const creatingLocation = page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === "/api/workspace/locations");
    await locationPicker.getByRole("button", { name: "Add location & use", exact: true }).click();
    const locationResponse = await creatingLocation, locationRequest = locationResponse.request().postDataJSON(), createdLocation = await json(locationResponse);
    assert.equal(createdLocation.id, locationRequest.id); assert.equal(createdLocation.company_entity_id, entity);
    await expect(page.getByRole("button", { name: "Receiving location", exact: true })).toContainText(createdLocationName);
    await expect.poll(async () => (await readManualDraft()).doc?.h.godown).toBe(createdLocation.id);
    assert.deepEqual(await post("/api/workspace/locations", locationRequest), createdLocation);
    assert.equal(Number((await db.query("select count(*) from inventory_locations where id=$1 and company_entity_id=$2", [createdLocation.id, entity])).rows[0].count), 1);
    assert.deepEqual(await supplierFinancialSnapshot(), beforeSupplierForm, "Location selection/creation is not a Purchase, stock receipt, accounting/payment write or finance enqueue");
    acceptanceStage = "saved draft restoration";
    const first = doc("Blue", 5, 2);
    first.lines[0].fabric = "Cotton";
    first.lines[0].work = "Hand block print";
    first.h.physical_receipt_confirmed = false;
    await save(first);
    await page.goto(`${base}/purchase/purchase-entry?draft=${first.id}`);
    await expect(
      page.getByRole("button", { name: "Edit Local acceptance kurta" }),
    ).toBeVisible();
    await page.screenshot({ path: `${output}/local-review-390.png` });
    await page.getByRole("button", { name: /^Received items/ }).click();
    await expect(
      page.getByRole("heading", { name: "Received items", exact: true }),
    ).toBeVisible();
    await page.screenshot({ path: `${output}/local-received-partial-390.png` });
    await page.getByRole("dialog", {name:"Received items", exact:true}).getByRole("button", { name: "Done", exact: true }).click();
    await page
      .getByRole("button", { name: "Review purchase entry", exact: true })
      .click();
    await page.screenshot({ path: `${output}/local-preview-390.png` });
    acceptanceStage = "preview and initial confirmation";
    const response = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/purchase-invoices/share-post") &&
        r.request().method() === "POST",
      { timeout: 120000 },
    );
    await page
      .getByRole("button", { name: "Confirm purchase", exact: true })
      .click();
    const actual = await response,
      record = await json(actual),
      originalRequest = actual.request().postDataJSON();
    await expect(
      page.getByRole("heading", { name: "Purchase recorded" }),
    ).toBeVisible();
    await page.screenshot({ path: `${output}/local-recorded-390.png` });
    acceptanceStage = "receipt, return and financial data invariants";
    const purchase = record.purchaseId;
    assert(purchase);
    assert.equal(
      Number(
        (
          await db.query("select total from purchase_entries where id=$1", [
            purchase,
          ])
        ).rows[0].total,
      ),
      525,
      "Full invoice liability, only two physical pieces accepted",
    );
    const pieces = async (id: string) =>
      (
        await db.query(
          "select id,barcode,cost_price,status,quantity,metadata from inventory_units where metadata->>'purchaseId'=$1 order by id",
          [id],
        )
      ).rows;
    const initial = await pieces(purchase);
    assert.equal(initial.length, 2);
    const originalReceipt = (
      await db.query(
        "select stage,received_at from purchase_invoice_receipts where purchase_id=$1",
        [purchase],
      )
    ).rows[0];
    assert(originalReceipt);
    assert.notEqual(
      new Date(originalReceipt.received_at).toISOString().slice(0, 10),
      first.h.date,
      "The fixture separates original invoice date from physical receipt date",
    );
    const returnWorklist = await post("/api/purchase-invoices/worklist", {
      entity,
      stage: originalReceipt.stage,
      offset: 0,
      localIds: [],
      search: String(first.h.bill_no),
      returnsOnly: true,
    });
    const originalReturnChoice = returnWorklist.receipts.find(
      (receipt: any) => receipt.purchase_id === purchase,
    );
    assert(originalReturnChoice, "The partially received purchase is return-eligible");
    assert.equal(originalReturnChoice.document.h.date, first.h.date);
    assert.equal(
      Number(originalReturnChoice.document.sourceTotal),
      525,
      "Return selection shows the original full invoice liability despite partial stock",
    );
    const recordedWorklist = await post("/api/purchase-invoices/worklist", {
      entity, stage: originalReceipt.stage, offset: 0, localIds: [],
      search: String(first.h.bill_no), recordsOnly: true,
    });
    const originalRecordSummary = recordedWorklist.receipts.find((receipt: any) => receipt.purchase_id === purchase)?.summary;
    assert.deepEqual(originalRecordSummary, {
      reference: record.document.h.vchr ? String(record.document.h.vchr) : null,
      invoice: String(first.h.bill_no), quantities: [{ unit: "pcs", quantity: 5 }], total: 525,
    }, "Recorded rows use original saved invoice identity, five invoiced pieces and full liability despite two received pieces");
    for (const flags of [{ recordsOnly: true, stage: "draft" }, { recordsOnly: true, returnsOnly: true }, { recordsOnly: "yes" }]) {
      assert.equal((await ctx.request.post(base + "/api/purchase-invoices/worklist", {
        data: { entity, stage: originalReceipt.stage, offset: 0, localIds: [], ...flags },
      })).status(), 400);
    }
    assert.equal((await ctx.request.post(base + "/api/purchase-invoices/worklist", {
      data: { entity: randomUUID(), stage: originalReceipt.stage, offset: 0, localIds: [], recordsOnly: true },
    })).status(), 403, "Recorded summary enrichment cannot read a foreign branch");
    assert(
      initial.every(
        (row) =>
          row.metadata.pieceColour === "Blue" && row.metadata.pieceSize === "M",
      ),
    );
    assert.equal(
      (await post("/api/purchase-invoices/share-post", originalRequest))
        .purchaseId,
      purchase,
    );
    assert.equal(
      (await pieces(purchase)).length,
      2,
      "Actual HTTP replay produces no extra pieces",
    );
    const receive = {
      purchaseId: purchase,
      eventId: randomUUID(),
      revision: 0,
      lines: [
        {
          id: first.lines[0].id,
          receivedQty: 5,
          partitions: [
            {
              id: "variant",
              colour: "Blue",
              size: "M",
              quantity: 5,
              location: main,
            },
          ],
        },
      ],
    };
    const completed = await post("/api/purchase-invoices/receiving", receive);
    assert.equal(completed.purchaseId, purchase);
    assert.deepEqual(
      await post("/api/purchase-invoices/receiving", receive),
      completed,
    );
    const five = await pieces(purchase);
    assert.equal(five.length, 5);
    assert.deepEqual(
      five.filter((row) => initial.some((p) => p.id === row.id)),
      initial,
      "Earlier pieces/costs/metadata remain unchanged",
    );
    assert.equal(
      (
        await db.query(
          "select count(*) from accounting_transactions where related_entity_type='purchase_entry' and related_entity_id=$1",
          [purchase],
        )
      ).rows[0].count,
      "1",
      "Later receiving never posts another invoice accounting entry",
    );
    const second = doc("Red", 3, 3);
    second.lines[0].name = "Same supplier design in Red";
    second.lines[0].fabric = "Do not overwrite the existing master";
    await save(second);
    const other = await post("/api/purchase-invoices/share-post", {
      document: second,
    });
    assert.equal(
      other.document.lines[0].pid,
      record.document.lines[0].pid,
      "Repeat article combines the item despite different displayed description/colour",
    );
    assert.equal((await pieces(other.purchaseId)).length, 3);
    assert.deepEqual(
      (
        await get(
          `/api/purchase-invoices/masters?kind=item-colours&entity=${entity}&product=${record.document.lines[0].pid}`,
        )
      ).colours,
      ["Blue", "Red"],
    );
    assert.equal(
      (
        await db.query(
          "select metadata#>>'{purchase_attributes,fabric}' fabric from products where id=$1",
          [record.document.lines[0].pid],
        )
      ).rows[0].fabric,
      "Cotton",
      "New-item attributes persist, while later purchases do not overwrite the Item Master",
    );
    const differentSupplier = doc("Blue", 1, 1);
    Object.assign(differentSupplier.h, {
      party: createdSupplier.id,
      supplier_name: createdSupplier.name,
      supplier_gstin: createdSupplier.gstin,
    });
    await save(differentSupplier);
    const separateSupplierPurchase = await post("/api/purchase-invoices/share-post", {
      document: differentSupplier,
    });
    assert.notEqual(
      separateSupplierPurchase.document.lines[0].pid,
      record.document.lines[0].pid,
      "Different suppliers using the same printed article keep separate item identities",
    );
    assert.equal(
      (
        await db.query("select supplier_id from purchase_entries where id=$1", [
          separateSupplierPurchase.purchaseId,
        ])
      ).rows[0].supplier_id,
      createdSupplier.id,
    );
    assert.equal((await pieces(separateSupplierPurchase.purchaseId)).length, 1);
    async function giveBack(quantity: number) {
      const plan = await get(`/api/purchase-invoices/reversal?id=${purchase}`),
        item = plan.items.find(
          (r: any) => r.colour === "Blue" && r.size === "M",
        ),
        value = purchaseReturnValue(item.basis, item.returned, quantity),
        body = {
          id: randomUUID(),
          purchaseId: purchase,
          date: "2026-11-20",
          reason: "Fictional acceptance return",
          basisVersion: plan.financialVersion,
          lines: [
            {
              sourceLine: item.sourceLine,
              productId: item.productId,
              location: main,
              colour: item.colour,
              size: item.size,
              quantity,
              credit: value.total,
              operationId: randomUUID(),
            },
          ],
        };
      const result = await post("/api/purchase-invoices/return-batch", body);
      assert.deepEqual(
        await post("/api/purchase-invoices/return-batch", body),
        result,
      );
      return { body, result, value };
    }
    const returned = await giveBack(2);
    assert.equal(returned.value.total, 210);
    const source = await get(
      `/api/purchase-invoices/adjustments?purchase=${purchase}`,
    );
    assert(source.hasReturns);
    const change = purchaseAdjustment(
      source.document,
      source.total,
      source.adjustments,
      `line:${first.lines[0].id}`,
      80,
      source.financialState,
    );
    assert.equal(change.total, -63);
    assert.equal(change.lineDeltas[0].quantity, 3);
    const correction = {
        id: randomUUID(),
        purchaseId: purchase,
        revision: source.adjustments.length,
        target: change.target,
        value: 80,
        date: "2026-11-20",
        reason: "Fictional kept-unit acceptance",
        reviewedTotal: change.total,
        basisVersion: source.financialState.version,
      },
      stockBefore = await pieces(purchase);
    await post("/api/purchase-invoices/adjustments", correction);
    await post("/api/purchase-invoices/adjustments", correction);
    assert.deepEqual(
      await pieces(purchase),
      stockBefore,
      "Actual HTTP amount-only correction does not move stock",
    );
    assert.equal(
      (await giveBack(1)).value.total,
      84,
      "Later return uses corrected source price and GST",
    );
    acceptanceStage = "linked original purchase and actual return history";
    const linkedHistory = await get(
      `/api/purchase-invoices/linked-records?purchase=${purchase}`,
    );
    assert.equal(linkedHistory.purchase.id, purchase);
    assert.equal(linkedHistory.purchase.invoice, first.h.bill_no);
    assert.equal(linkedHistory.purchase.date, first.h.date);
    assert.equal(linkedHistory.purchase.total, 525);
    assert.equal(linkedHistory.purchase.supplierId, supplier);
    assert.equal(linkedHistory.purchase.document.id, record.document.id);
    assert.equal(linkedHistory.purchase.document.lines[0].supplierCode, article);
    assert.equal(
      linkedHistory.purchase.document.lines[0].pid,
      record.document.lines[0].pid,
    );
    assert.equal(linkedHistory.purchase.document.lines[0].qty, 5);
    assert.equal(
      linkedHistory.purchase.document.lines[0].rate,
      100,
      "History preserves the original invoice price after a kept-unit correction",
    );
    assert.equal(
      linkedHistory.events.find((event: any) => event.id === returned.body.id)?.detail,
      returned.body.reason,
      "History serializes the actual saved return reason",
    );
    assert.equal(
      linkedHistory.events.find((event: any) => event.id === correction.id)?.href,
      `/purchase/purchase-returns?purchase=${purchase}&mode=correction&event=${correction.id}`,
    );
    assert.equal(
      (
        await ctx.request.get(
          `${base}/api/purchase-invoices/linked-records?purchase=${randomUUID()}`,
        )
      ).status(),
      404,
      "An unknown purchase cannot expose linked history",
    );
    // Real label API and queue. The fictional device has no agent/token or physical
    // printer, so nothing can be sent outside this isolated local business.
    const labelDevice = randomUUID(),
      labelPrinter = randomUUID(),
      template = productLabelV1("50x30");
    await db.query(
      "insert into bridge_devices(id,business_id,location_id,name,os,secret_hash)values($1,$2,$3,'Fictional offline acceptance device','macos',$4)",
      [labelDevice, user.businessId, main, randomUUID()],
    );
    await db.query(
      "insert into printers(id,business_id,location_id,device_id,system_name,display_name,purpose,language,status)values($1,$2,$3,$4,$5,'Fictional offline label queue','labels','tspl','offline')",
      [
        labelPrinter,
        user.businessId,
        main,
        labelDevice,
        `LOCAL-NOT-A-PRINTER-${randomUUID()}`,
      ],
    );
    await db.query(
      "insert into label_templates(business_id,name,kind,width_mm,height_mm,gap_mm,elements)values($1,'Fictional acceptance label','product',$2,$3,$4,$5)",
      [
        user.businessId,
        template.widthMm,
        template.heightMm,
        template.gapMm,
        JSON.stringify(template.elements),
      ],
    );
    const allPieces = await pieces(purchase),
      labelBatches = await Promise.all(
        [0, 1].map((revision) =>
          get(
            `/api/retail/purchase-labels?purchase=${purchase}&receiptRevision=${revision}`,
          ),
        ),
      );
    assert.deepEqual(
      labelBatches
        .flatMap((batch) => batch.units.map((row: any) => row.id))
        .sort(),
      allPieces
        .filter(
          (row) =>
            row.status === "in_stock" &&
            Number(row.quantity) > 0 &&
            !row.metadata.condition &&
            !row.metadata.reservation &&
            row.barcode === `UF-${row.id}`,
        )
        .map((row) => row.id)
        .sort(),
      "Returned/consumed pieces are not offered as new labels",
    );
    const batchIndex = labelBatches.findIndex((batch) => batch.units.length),
      labels = labelBatches[batchIndex];
    assert(labels.units.length > 0);
    const printIntent = {
      purchaseId: purchase,
      receiptRevision: batchIndex,
      requestId: randomUUID(),
      unitIds: labels.units.map((row: any) => row.id),
      printerId: labelPrinter,
      confirm: true,
      productLabelPaper:'100x50',
      expectedLayout: productLabelV1('100x50'),
    };
    const narrow=await ctx.request.post(base+'/api/retail/purchase-labels',{data:{...printIntent,productLabelPaper:'50x30',expectedLayout:productLabelV1('50x30')}});assert.equal(narrow.status(),400);assert.equal((await narrow.json()).code,'label_identity_too_wide');
    const wrongLayout = await ctx.request.post(
      base + "/api/retail/purchase-labels",
      {
        data: {
          ...printIntent,
          expectedLayout: { ...printIntent.expectedLayout, heightMm: 49 },
        },
      },
    );
    assert.equal(wrongLayout.status(), 409);
    assert.equal((await wrongLayout.json()).code, "label_layout_changed");
    assert.equal(
      (
        await db.query("select count(*) from print_jobs where entity_id=$1", [
          purchase,
        ])
      ).rows[0].count,
      "0",
    );
    const queued = await post("/api/retail/purchase-labels", printIntent),
      replayed = await post("/api/retail/purchase-labels", printIntent);
    assert.equal(queued.job.id, replayed.job.id);
    assert.equal(queued.job.status, "queued");
    assert.equal(queued.job.quantity, labels.units.length);
    assert(
      queued.job.payload.every(
        (row: any) =>
          row.copies === 1 &&
          labels.units.some((unit: any) => unit.barcode === row.fields.barcode),
      ),
    );
    assert.equal(
      (
        await db.query("select count(*) from print_jobs where entity_id=$1", [
          purchase,
        ])
      ).rows[0].count,
      "1",
      "HTTP print replay does not queue a second job",
    );
    assert.deepEqual(
      await pieces(purchase),
      allPieces,
      "Label queue does not move stock",
    );
    const account = (
      await db.query(
        "select party_account_read($1,$1,$2,$3,$4,'supplier',0) r",
        [user.businessId, entity, user.id, supplier],
      )
    ).rows[0].r;
    assert(
      account.entries.some((r: any) => r.kind === "purchase_amount_adjustment"),
    );
    const sums = (
      await db.query(
        "select (select coalesce(sum(r.total_amount),0) from purchase_returns r join purchase_entries p on p.id=r.purchase_entry_id where p.business_group_id=$1 and p.supplier_id=$2 and r.status='posted') returns,(select coalesce(sum(a.total_delta),0) from purchase_amount_adjustments a join purchase_entries p on p.id=a.purchase_id where p.business_group_id=$1 and p.supplier_id=$2) adjustments",
        [user.businessId, supplier],
      )
    ).rows[0];
    assert.equal(Number(account.summary.returnCredit), Number(sums.returns));
    assert.equal(
      Number(account.summary.adjustments),
      Number(sums.adjustments),
      "Supplier account keeps original return credits and stock-free corrections separate",
    );
    // Real private Storage bytes and credit-link replay; this is evidence only,
    // never another supplier credit or a refund/settlement.
    const fileId = randomUUID(),
      file = await readFile("docs/implementation/evidence/purchase/runtime/purchase-entry-D01.pdf"),
      upload = {
        purchaseId: purchase,
        batchId: returned.body.id,
        id: fileId,
        file: {
          name: "fictional-supplier-credit.pdf",
          mimeType: "application/pdf",
          buffer: file,
        },
      };
    await json(
      await ctx.request.post(base + "/api/purchase-invoices/credit-file", {
        multipart: upload,
      }),
    );
    await json(
      await ctx.request.post(base + "/api/purchase-invoices/credit-file", {
        multipart: upload,
      }),
    );
    const downloaded = await ctx.request.get(
      `${base}/api/purchase-invoices/credit-file?purchase=${purchase}&id=${fileId}`,
    );
    assert(downloaded.ok());
    assert.equal(downloaded.headers()["cache-control"], "private, no-store");
    assert.deepEqual(await downloaded.body(), file);
    const accounting = (
      await db.query(
        "select * from accounting_transactions where business_group_id=$1 or company_entity_id=$2 order by id",
        [user.businessId, entity],
      )
    ).rows;
    const credit = {
      id: randomUUID(),
      purchaseId: purchase,
      batchId: returned.body.id,
      reference: `FICTIONAL-CN-${randomUUID().slice(0, 8)}`,
      amount: 210,
      date: "2026-11-20",
      attachmentId: fileId,
    };
    await post("/api/purchase-invoices/supplier-credit", credit);
    await post("/api/purchase-invoices/supplier-credit", credit);
    assert.deepEqual(
      (
        await db.query(
          "select * from accounting_transactions where business_group_id=$1 or company_entity_id=$2 order by id",
          [user.businessId, entity],
        )
      ).rows,
      accounting,
    );
    acceptanceStage = "original and correction supplier evidence targets";
    const evidenceStockBefore = await pieces(purchase);
    const financialSnapshot = async () => ({
      accounting: (await db.query(
        "select * from accounting_transactions where business_group_id=$1 or company_entity_id=$2 order by id",
        [user.businessId, entity],
      )).rows,
      original: (await db.query("select * from purchase_entries where id=$1", [purchase])).rows,
      payments: (await db.query("select * from purchase_payments where business_id=$1 order by id", [user.businessId])).rows,
      stockUnits: (await db.query("select * from inventory_units where company_entity_id=$1 order by id", [entity])).rows,
      stockMovements: (await db.query("select * from inventory_movements where business_group_id=$1 or from_entity_id=$2 or to_entity_id=$2 order by id", [user.businessId, entity])).rows,
      financialOutbox: (await db.query("select * from bridge_financial_outbox where business_id=$1 order by id", [user.businessId])).rows,
      supplierAccount: (await db.query("select party_account_read($1,$1,$2,$3,$4,'supplier',0) r", [user.businessId, entity, user.id, supplier])).rows,
      corrections: (await db.query("select * from purchase_amount_adjustments where purchase_id=$1 order by id", [purchase])).rows,
      returns: (await db.query("select * from purchase_returns where purchase_entry_id=$1 order by id", [purchase])).rows,
    });
    const evidenceFinancialBefore = await financialSnapshot();
    const fileHash = createHash("sha256").update(file).digest("hex");
    async function retainEvidence(target: { adjustmentId?: string }, label: string, amount: number) {
      const attachmentId = randomUUID();
      const multipart = {
        id: attachmentId,
        purchaseId: purchase,
        ...target,
        file: { name: `fictional-${label}-credit.pdf`, mimeType: "application/pdf", buffer: file },
      };
      assert.deepEqual(await json(await ctx.request.post(base + "/api/purchase-invoices/credit-file", { multipart })), { id: attachmentId });
      assert.deepEqual(await json(await ctx.request.post(base + "/api/purchase-invoices/credit-file", { multipart })), { id: attachmentId });
      const request = {
        id: randomUUID(), purchaseId: purchase, ...target,
        reference: `FICTIONAL-${label}-${randomUUID().slice(0, 8)}`,
        date: "2026-11-20", amount, attachmentId,
      };
      const saved = await post("/api/purchase-invoices/supplier-credit", request);
      assert.equal(saved.id, request.id);
      assert.equal(saved.purchase_id, purchase);
      assert.equal(saved.return_batch_id, null);
      assert.equal(saved.adjustment_id, target.adjustmentId || null);
      assert.equal(saved.attachment_id, attachmentId);
      assert.equal(Number(saved.amount), amount);
      assert.deepEqual(await post("/api/purchase-invoices/supplier-credit", request), saved);
      const resolved = await post("/api/purchase-invoices/supplier-credit", {
        action: "resolve", id: request.id, purchaseId: purchase, ...target,
      });
      assert.equal(resolved.status, "committed");
      assert.equal(resolved.record.id, request.id);
      const query = new URLSearchParams({ purchase });
      if (target.adjustmentId) query.set("adjustment", target.adjustmentId);
      const reload = await get(`/api/purchase-invoices/supplier-credit?${query}`);
      assert.deepEqual(reload.notes.map((note: any) => note.id), [request.id]);
      const downloadedFile = await ctx.request.get(`${base}/api/purchase-invoices/credit-file?purchase=${purchase}&id=${attachmentId}`);
      assert(downloadedFile.ok());
      assert.equal(downloadedFile.headers()["cache-control"], "private, no-store");
      assert.equal(createHash("sha256").update(await downloadedFile.body()).digest("hex"), fileHash);
      assert.deepEqual(await downloadedFile.body(), file);
      const retained = (await db.query(
        "select purchase_id,return_batch_id,adjustment_id,sha256,bytes from purchase_supplier_credit_files where id=$1",
        [attachmentId],
      )).rows[0];
      assert.deepEqual(retained, {
        purchase_id: purchase, return_batch_id: null, adjustment_id: target.adjustmentId || null,
        sha256: fileHash, bytes: file.length,
      });
      const changedTarget = target.adjustmentId ? {} : { adjustmentId: correction.id };
      assert.equal((await ctx.request.post(base + "/api/purchase-invoices/credit-file", {
        multipart: { ...multipart, adjustmentId: target.adjustmentId ? "" : correction.id },
      })).status(), 409, "A retained file identity cannot be moved to another evidence target");
      assert.equal((await ctx.request.post(base + "/api/purchase-invoices/credit-file", {
        multipart: { ...multipart, file: { ...multipart.file, buffer: Buffer.concat([file, Buffer.from("\n% changed fixture bytes\n")]) } },
      })).status(), 409, "A retained file identity cannot adopt different bytes");
      const { adjustmentId: _adjustmentId, ...originalRequest } = request;
      void _adjustmentId;
      for (const action of [undefined, "resolve"]) {
        assert.equal((await ctx.request.post(base + "/api/purchase-invoices/supplier-credit", {
          data: { ...originalRequest, ...changedTarget, ...(action ? { action } : {}) },
        })).status(), 409, "A credit request or resolve cannot adopt a different original/correction target");
      }
      return { request, saved, attachmentId };
    }
    const originalEvidence = await retainEvidence({}, "ORIGINAL", 31.5);
    const correctionEvidence = await retainEvidence({ adjustmentId: correction.id }, "CORRECTION", 14.7);
    assert.deepEqual(
      (await get(`/api/purchase-invoices/supplier-credit?purchase=${purchase}&batch=${returned.body.id}`)).notes.map((note: any) => note.id),
      [credit.id],
      "Return evidence stays separately linked after original/correction evidence is added",
    );
    const invalidEvidenceTargets: Record<string, string>[] = [
      { adjustmentId: randomUUID() },
      { batchId: returned.body.id, adjustmentId: correction.id },
    ];
    for (const invalidTarget of invalidEvidenceTargets) {
      const expectedStatus = invalidTarget.batchId ? 400 : 404;
      assert.equal((await ctx.request.post(base + "/api/purchase-invoices/supplier-credit", {
        data: { ...originalEvidence.request, id: randomUUID(), ...invalidTarget },
      })).status(), expectedStatus);
      assert.equal((await ctx.request.post(base + "/api/purchase-invoices/credit-file", {
        multipart: { id: randomUUID(), purchaseId: purchase, ...invalidTarget, file: upload.file },
      })).status(), expectedStatus);
    }
    assert.equal((await ctx.request.post(base + "/api/purchase-invoices/supplier-credit", {
      data: { ...correctionEvidence.request, id: randomUUID(), attachmentId: originalEvidence.attachmentId },
    })).status(), 409, "A correction cannot attach an original-purchase evidence file");
    assert.equal((await ctx.request.post(base + "/api/purchase-invoices/supplier-credit", {
      data: { ...originalEvidence.request, id: randomUUID(), reference: credit.reference },
    })).status(), 409, "The supplier/reference uniqueness guard remains across all target kinds");
    assert.equal((await ctx.request.post(base + "/api/purchase-invoices/supplier-credit", {
      data: { ...originalEvidence.request, id: randomUUID(), purchaseId: other.purchaseId, adjustmentId: correction.id },
    })).status(), 404, "A real correction from another Purchase cannot be linked to this Purchase");
    const evidenceHistory = await get(`/api/purchase-invoices/linked-records?purchase=${purchase}`);
    const originalEvidenceHref = evidenceHistory.events.find((event: any) => event.id === originalEvidence.request.id)?.href;
    const correctionEvidenceHref = evidenceHistory.events.find((event: any) => event.id === correctionEvidence.request.id)?.href;
    assert.equal(originalEvidenceHref, `/r/${purchase}?creditNote=${originalEvidence.request.id}`);
    assert.equal(correctionEvidenceHref, `/purchase/purchase-returns?purchase=${purchase}&mode=correction&event=${correction.id}&creditNote=${correctionEvidence.request.id}`);
    assert.deepEqual(await financialSnapshot(), evidenceFinancialBefore, "Document links do not mutate source, returns, corrections, business accounting/payments, inventory/movements, financial outbox or supplier account");
    assert.deepEqual(await pieces(purchase), evidenceStockBefore, "Evidence-only links do not move or reprice inventory");
    const anonymous = await browser.newContext();
    const denied = await anonymous.request.get(
      `${base}/api/purchase-invoices/credit-file?purchase=${purchase}&id=${fileId}`,
    );
    assert(
      [401, 307].includes(denied.status()) ||
        new URL(denied.url()).pathname === "/login",
    );
    for (const attachmentId of [originalEvidence.attachmentId, correctionEvidence.attachmentId]) {
      const inaccessible = await anonymous.request.get(`${base}/api/purchase-invoices/credit-file?purchase=${purchase}&id=${attachmentId}`);
      assert([401, 307].includes(inaccessible.status()) || new URL(inaccessible.url()).pathname === "/login");
    }
    await anonymous.close();
    assert.equal(
      (
        await ctx.request.post(base + "/api/purchase-invoices/adjustments", {
          data: correction,
          headers: { origin: "https://foreign.example" },
        })
      ).status(),
      403,
    );
    const stale = await ctx.request.post(
      base + "/api/purchase-invoices/adjustments",
      { data: { ...correction, id: randomUUID() } },
    );
    assert.equal(stale.status(), 409);
    const viewerEmail = `viewer-${randomUUID()}@purchase.threadflo.test`,
      created = await admin.auth.admin.createUser({
        email: viewerEmail,
        password: "LocalViewerAcceptance-2026!",
        email_confirm: true,
      });
    assert.ifError(created.error);
    const viewer = created.data.user!;
    const membership = await admin
      .from("user_profiles")
      .insert({
        user_id: viewer.id,
        business_id: user.businessId,
        full_name: "Local read-only acceptance",
        role: "viewer",
      });
    assert.ifError(membership.error);
    const publicClient = createClient(status.API_URL, status.ANON_KEY, {
        auth: { persistSession: false },
      }),
      session = await publicClient.auth.signInWithPassword({
        email: viewerEmail,
        password: "LocalViewerAcceptance-2026!",
      });
    assert.ifError(session.error);
    const forbidden = await ctx.request.get(
      `${base}/api/purchase-invoices/adjustments?purchase=${purchase}`,
      {
        headers: {
          authorization: `Bearer ${session.data.session!.access_token}`,
        },
      },
    );
    assert.equal(
      forbidden.status(),
      403,
      "Read-only staff cannot inspect financial correction internals",
    );
    assert.equal((await ctx.request.post(base + "/api/purchase-invoices/worklist", {
      data: { entity, stage: "received", offset: 0, localIds: [], recordsOnly: true },
      headers: { authorization: `Bearer ${session.data.session!.access_token}` },
    })).status(), 403, "Read-only staff cannot inspect the Purchase record summary API");
    assert.equal(
      (
        await ctx.request.get(
          `${base}/api/purchase-invoices/linked-records?purchase=${purchase}`,
          {
            headers: {
              authorization: `Bearer ${session.data.session!.access_token}`,
            },
          },
        )
      ).status(),
      403,
      "Read-only staff cannot inspect linked Purchase history",
    );
    for (const path of [
      `/api/purchase-invoices/supplier-credit?purchase=${purchase}`,
      `/api/purchase-invoices/supplier-credit?purchase=${purchase}&adjustment=${correction.id}`,
      `/api/purchase-invoices/credit-file?purchase=${purchase}&id=${originalEvidence.attachmentId}`,
      `/api/purchase-invoices/credit-file?purchase=${purchase}&id=${correctionEvidence.attachmentId}`,
    ]) {
      assert.equal((await ctx.request.get(base + path, {
        headers: { authorization: `Bearer ${session.data.session!.access_token}` },
      })).status(), 403, "Read-only staff cannot inspect private supplier evidence");
    }
    async function linkEvidenceThroughUI(adjustmentId: string | undefined, label: string, amount: number) {
      acceptanceStage = `actual ${label} supplier evidence form`;
      await page.getByRole("dialog", { name: "Supplier credit note", exact: true }).getByRole("button", { name: "Link another supplier credit note", exact: true }).click();
      const form = page.getByRole("dialog", { name: "Supplier credit note", exact: true });
      await expect(form.getByLabel("Credit note amount", { exact: true })).toHaveValue("");
      const reference = `FICTIONAL-UI-${label}-${randomUUID().slice(0, 8)}`;
      await form.getByLabel("Credit note number", { exact: true }).fill(reference);
      await form.getByLabel("Credit note date", { exact: true }).fill("2026-11-20");
      await form.getByLabel("Credit note amount", { exact: true }).fill(String(amount));
      await form.locator('input[type="file"]').setInputFiles({ name: `fictional-ui-${label}.pdf`, mimeType: "application/pdf", buffer: file });
      const uploading = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname === "/api/purchase-invoices/credit-file");
      const linking = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname === "/api/purchase-invoices/supplier-credit");
      await form.getByRole("button", { name: "Link credit note", exact: true }).click();
      const uploaded = await json(await uploading);
      const linked = await json(await linking);
      assert.equal(linked.reference, reference);
      assert.equal(linked.purchase_id, purchase);
      assert.equal(linked.return_batch_id, null);
      assert.equal(linked.adjustment_id, adjustmentId || null);
      assert.equal(linked.attachment_id, uploaded.id);
      assert.equal(Number(linked.amount), amount);
      assert.equal(linked.request.purchaseId, purchase);
      assert.equal(linked.request.adjustmentId, adjustmentId);
      assert.equal(linked.request.batchId, undefined);
      await expect(page.getByText(reference, { exact: true })).toBeVisible();
      const pendingKey = `threadflo:purchase-credit-note:v1:${user.businessId}:${user.id}:${purchase}:${adjustmentId ? `adjustment:${adjustmentId}` : "original"}`;
      assert.equal(await page.evaluate((key) => localStorage.getItem(key), pendingKey), null, "The acknowledged UI link clears its own scoped pending request");
      await page.reload();
      await expect(page.getByText(reference, { exact: true })).toBeVisible();
      const attachmentHref = `/api/purchase-invoices/credit-file?purchase=${purchase}&id=${uploaded.id}`;
      await expect(page.locator(`a[href="${attachmentHref}"]`)).toBeVisible();
      const retained = await ctx.request.get(base + attachmentHref);
      assert(retained.ok());
      assert.equal(retained.headers()["cache-control"], "private, no-store");
      assert.equal(createHash("sha256").update(await retained.body()).digest("hex"), fileHash);
      assert.deepEqual(await retained.body(), file);
      const savedFile = (await db.query("select return_batch_id,adjustment_id,sha256 from purchase_supplier_credit_files where id=$1", [uploaded.id])).rows[0];
      assert.deepEqual(savedFile, { return_batch_id: null, adjustment_id: adjustmentId || null, sha256: fileHash });
      return { id: linked.id, attachmentId: uploaded.id, reference };
    }
    acceptanceStage = "reloaded original supplier document UI";
    const creditResponses: { samePurchase: boolean; status: number; containsOriginal: boolean }[] = [];
    page.on("response", async response => {
      const url = new URL(response.url());
      if (url.pathname === "/api/purchase-invoices/supplier-credit" && response.request().method() === "GET") {
        const result = await response.json().catch(() => ({}));
        creditResponses.push({samePurchase: url.searchParams.get("purchase") === purchase, status: response.status(), containsOriginal: result.notes?.some((note: {id: string}) => note.id === originalEvidence.request.id) || false});
      }
    });
    await page.goto(base + originalEvidenceHref);
    // The generic record route first hydrates the operational snapshot, then the
    // private purchase history. Both requests use the real local database.
    await page.getByRole("heading", { name: "Purchase recorded", exact: true }).waitFor({ timeout: 120000 });
    await expect(page.getByText(originalEvidence.request.reference, { exact: true })).toBeVisible({timeout: 90000}).catch(async error => {
      const url = new URL(page.url());
      const state = {samePurchase: url.pathname === `/r/${purchase}`, requestedNote: url.searchParams.get("creditNote") === originalEvidence.request.id,
        headings: await page.getByRole("heading").allTextContents(), dialogs: await page.getByRole("dialog").count(),
        alerts: await page.getByRole("alert").allTextContents(), creditResponses};
      await writeFile(output + "/credit-document-diagnostic.json", JSON.stringify(state, null, 2));
      throw error;
    });
    await expect(page.getByRole("link", { name: "View attached supplier document" })).toHaveAttribute("href", `/api/purchase-invoices/credit-file?purchase=${purchase}&id=${originalEvidence.attachmentId}`);
    await page.reload();
    await expect(page.getByText(originalEvidence.request.reference, { exact: true })).toBeVisible();
    const originalFormEvidence = await linkEvidenceThroughUI(undefined, "ORIGINAL", 21.25);
    await page.screenshot({ path: `${output}/local-original-credit-evidence-390.png` });
    acceptanceStage = "More history and recorded correction navigation";
    await page.goto(`${base}/more/purchases`);
    await expect(page.getByRole('heading',{name:'Purchase records',exact:true})).toBeVisible();
    const purchaseRecords = page.getByRole("list", { name: "Purchase records", exact: true });
    const recordedLink = purchaseRecords.locator(`a[href="/more/purchases/${purchase}"]`);
    await expect(recordedLink).toContainText(String(first.h.bill_no));
    await expect(recordedLink).toContainText("Example Textiles · Fictional");
    await expect(recordedLink).toContainText(/5\s*pcs/);
    await expect(recordedLink).toContainText(/₹\s*525/);
    await expect(page.getByRole('textbox',{name:'Search supplier or invoice'})).toHaveCount(0);
    await expect(purchaseRecords.locator(`a[href*="${manualDraft.id}"]`)).toHaveCount(0);
    await expect(page.getByText("Draft", { exact: true })).toHaveCount(0);
    await page.screenshot({path:`${output}/local-purchase-records-390.png`});
    await recordedLink.click();
    await page.waitForURL(url=>url.pathname===`/more/purchases/${purchase}`);
    await page.getByRole("heading", { name: "Purchase details", exact: true }).waitFor();
    await expect(page.locator(".purchase-details-total")).toContainText("525");
    await expect(page.locator(".purchase-details-content")).toContainText(first.lines[0].name);
    await expect(page.getByRole("link", { name: /^Open purchase record/ })).toHaveAttribute("href", `/r/${purchase}`);
    await page.screenshot({ path: `${output}/node-2387-8341-390.png` });
    for (const [kind,event,node,expected] of [["return",returned.body.id,"8357",returned.value.total],["adjustment",correction.id,"8383",change.total]] as const) {
      await page.goto(`${base}/more/purchases/${purchase}?event=${event}&kind=${kind}`);
      await page.getByRole("heading", { name: kind === "return" ? "Purchase return record" : "Purchase amount adjustment", exact: true }).waitFor();
      await expect(page.locator(".purchase-linked-card")).toContainText(String(first.h.bill_no));
      await expect(page.locator(".purchase-linked-card")).toBeVisible();
      const values = await page.locator(".purchase-linked-card dd").allTextContents();
      assert.equal(Number(values.at(-1)?.replace(/[^0-9.-]/g,"")), Number(expected), "Read-only linked detail uses the stored event amount");
      const basis = kind === "return" ? returned.value : change;
      assert.deepEqual(values.map(value=>Number(value.replace(/[^0-9.-]/g,""))), [basis.base,basis.cgst,basis.sgst,...(basis.igst?[basis.igst]:[]),Number(expected)], "Stored linked tax components retain their existing currency units");
      assert(!values.some(value=>value.includes("NaN")));
      await expect(page.getByRole("textbox")).toHaveCount(0);
      await page.screenshot({ path: `${output}/node-2387-${node}-390.png` });
      await page.getByRole("link", { name: kind === "return" ? "Back to purchase" : "Done", exact: true }).click();
      await page.getByRole("heading", { name: "Purchase details", exact: true }).waitFor();
    }
    await page.getByRole("link", { name: /^Open purchase record/ }).click();
    await page.waitForURL(url=>url.pathname===`/r/${purchase}`);await expect(page.getByRole('heading',{name:'Purchase recorded',exact:true})).toBeVisible();await page.screenshot({path:`${output}/local-reopened-record-390.png`});
    await page.goto(
      base + correctionEvidenceHref,
    );
    await expect(
      page.getByRole("heading", { name: "Amount correction recorded" }),
    ).toBeVisible();
    await expect(page.getByText(correctionEvidence.request.reference, { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "View attached supplier document" })).toHaveAttribute("href", `/api/purchase-invoices/credit-file?purchase=${purchase}&id=${correctionEvidence.attachmentId}`);
    await page.reload();
    await expect(page.getByText(correctionEvidence.request.reference, { exact: true })).toBeVisible();
    const correctionFormEvidence = await linkEvidenceThroughUI(correction.id, "CORRECTION", 7.35);
    await page.screenshot({ path: `${output}/local-correction-credit-evidence-390.png` });
    assert.deepEqual(await financialSnapshot(), evidenceFinancialBefore, "Actual original/correction browser form uploads and links leave all source, stock, accounting, payments, outbox and supplier balance records unchanged");
    assert.deepEqual(await pieces(purchase), evidenceStockBefore);
    await page.getByRole("dialog", { name: "Supplier credit note", exact: true }).getByRole("button", { name: "Close", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Supplier credit note", exact: true })).toHaveCount(0);
    await page.screenshot({ path: `${output}/local-correction-recorded-390.png` });
    for (const width of [320, 360, 430, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
    }
    // Distinct, actually persisted suppliers using the same article remain separate
    // in the contextual return picker. This is read-only; no sample history is invented.
    acceptanceStage = "actual photo-context supplier creation and new-item preparation";
    await page.setViewportSize({ width: 390, height: 844 });
    const photoPreparationBefore = await financialSnapshot();
    const photoPreparation = doc("Blue", 1, 1); photoPreparation.h.purchase_manual_entry = false;
    photoPreparation.source = "photo"; photoPreparation.sourceTotal = 105;
    const sourceBytes = await readFile("public/design-review-assets/supplier-page-1.png");
    const sourceReserved = await post("/api/capture/assets", { entity, mode: "invoice", targetType: "draft", targetId: photoPreparation.id, size: sourceBytes.length, mime: "image/png", method: "upload" });
    const uploadedSource = await admin.storage.from(sourceReserved.bucket).uploadToSignedUrl(sourceReserved.path, sourceReserved.token, sourceBytes, { contentType: "image/png", upsert: false });
    assert.equal(uploadedSource.error, null);
    await post(`/api/capture/assets/${sourceReserved.id}`, {});
    photoPreparation.sourceUrl = `/api/capture/assets/${sourceReserved.id}`;
    photoPreparation.h.capture_pages = JSON.stringify([{ id: sourceReserved.id, url: photoPreparation.sourceUrl, mime: "image/png" }]);
    // The source fixture is retained verbatim; these values are manually entered.
    // This test does not assert OCR accuracy or supplier-document authenticity.
    await save(photoPreparation);
    await page.goto(`${base}/purchase/purchase-entry?draft=${photoPreparation.id}`);
    await page.getByRole("heading", { name: "Review purchase", exact: true }).waitFor();
    await page.getByRole("button", { name: "Edit supplier", exact: true }).click();
    await page.getByRole("button", { name: "+ Add new supplier", exact: true }).click();
    const photoSupplier = page.getByRole("dialog", { name: "New supplier", exact: true }), photoName = `Photo-context supplier ${randomUUID().slice(0,8)} · Fictional`;
    await photoSupplier.getByLabel("Supplier name", { exact: true }).fill(photoName);
    await photoSupplier.getByLabel("Phone", { exact: true }).fill("9000000000");
    await expect(photoSupplier.getByLabel("GSTIN · if available", { exact: true })).toHaveValue("");
    await photoSupplier.getByRole("checkbox", {name: /Supplier is unregistered/}).check();
    await page.screenshot({ path: `${output}/node-2387-2153-390.png` });
    const photoCreating = page.waitForResponse(response=>response.request().method()==="POST"&&new URL(response.url()).pathname==="/api/purchase-invoices/masters");
    await photoSupplier.getByRole("button", { name: "Save supplier", exact: true }).click();
    const photoCreatedResponse = await photoCreating, photoCreated = await json(photoCreatedResponse), photoCreateIntent = photoCreatedResponse.request().postDataJSON();
    assert.equal(photoCreateIntent.unregistered, true);
    assert.equal((await db.query("select metadata->>'gstRegistration' as registration from external_parties where id=$1", [photoCreated.id])).rows[0].registration, "Unregistered");
    assert.equal((await post("/api/purchase-invoices/masters",photoCreateIntent)).id,photoCreated.id);
    assert.equal((await ctx.request.post(base + "/api/purchase-invoices/masters", { data: {...photoCreateIntent, unregistered: false} })).status(), 409);
    await expect(page.getByRole("button", { name: "Edit supplier", exact: true })).toContainText(photoName);
    await page.getByRole("button", { name: "Add item", exact: true }).click();
    await page.getByRole("button", { name: "Create new item", exact: true }).click();
    const photoItem = page.getByRole("dialog", { name: "New item", exact: true }), photoArticle = `PHOTO-${randomUUID().slice(0,8)}`;
    for(const [label,value] of [["Item name · suggested","Kids shirt"],["Product type *","shirt"],["Supplier article *",photoArticle],["HSN *","6205"],["Quantity (pcs) *","8"],["Colour","White"],["Size","6Y"]]) await photoItem.getByLabel(label,{exact:true}).fill(value);
    await expect(photoItem.getByRole("button", { name: "Add item to purchase", exact: true })).toBeEnabled();
    await page.screenshot({ path: `${output}/node-2387-2166-390.png` });
    await photoItem.getByRole("button", { name: "Add item to purchase", exact: true }).click();
    await expect(page.getByRole("button", { name: "Edit Kids shirt", exact: true })).toBeVisible();
    const photoDraftKey=`threadflo:draft:v1:${user.businessId}:${user.id}:${entity}:pe:${photoPreparation.id}`;
    await expect.poll(async()=> (await get(`/api/visual-decomposition/draft?key=${encodeURIComponent(photoDraftKey)}`)).doc?.lines.find((line:any)=>line.supplierCode===photoArticle)?.qty).toBe("8");
    await page.reload(); await expect(page.getByRole("button", { name: "Edit Kids shirt", exact: true })).toBeVisible();
    assert.deepEqual(await financialSnapshot(),photoPreparationBefore,"Photo supplier/item preparation changes no stock, invoice liability, return, correction, accounting, payment or outbox effects");
    acceptanceStage = "actual distinct-supplier return and scanner contexts";
    for (const [original, chooseNode, scanNode] of [[other, "9954", "9970"], [separateSupplierPurchase, "9962", "9981"]] as const) {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`${base}/purchase/purchase-returns?purchase=${original.purchaseId}&mode=return`);
      await page.getByRole("heading", { name: "Return goods", exact: true }).waitFor();
      const addItems = page.getByRole("button",{name:"+ Add items",exact:true});
      await addItems.click();
      await expect(page.getByRole("button", { name: "+ Add", exact: true })).toHaveCount(1);
      await addItems.click();
      await expect(page.locator(".purchase-return-workspace")).toContainText(String(original.document.h.bill_no));
      await page.getByPlaceholder("Search or scan pieces",{exact:true}).focus();
      await expect(page.getByText("Choose an eligible item before reviewing.",{exact:true})).toBeVisible();
      await page.screenshot({ path: `${output}/node-2387-${chooseNode}-390.png` });
      await page.getByRole("button", { name: "Scan invoice item", exact: true }).click();
      const scan = page.getByRole("dialog", { name: "Scan return item", exact: true });
      await expect(scan.getByRole("button", { name: "Use matched item", exact: true })).toBeDisabled();
      await expect(scan).toContainText(String(original.document.h.bill_no));
      await page.screenshot({ path: `${output}/node-2387-${scanNode}-390.png` });
      await scan.locator(".tf-primary-action-bar").getByRole("button", { name: "Back to return", exact: true }).click();
      await expect(page.getByRole("button", { name: "Review return", exact: true })).toBeDisabled();
    }
    await writeFile(`${provenanceOutput}/browser-diagnostics.json`, JSON.stringify({ errors, consoleErrors, failedResponses }, null, 2));
    assert.deepEqual(errors, []);
    assert.deepEqual(consoleErrors, [], "The actual production UI has no browser console errors");
    assert.deepEqual(failedResponses, [], "Actual UI requests complete without HTTP errors; negative API guard checks run separately");
    await writeFile(
      ".threadflo-local/purchase-e2e.json",
      JSON.stringify(
        {
          purchase,
          other: other.purchaseId,
          differentSupplier: separateSupplierPurchase.purchaseId,
          manualSupplier: { id: manualSupplierRecord.id, draftId: manualDraft.id, gstin: "unknown", browserForm: true, draftReloaded: true, financialAndStockSnapshotUnchanged: true },
          returnId: returned.body.id,
          correction: correction.id,
          evidence: { original: originalEvidence.request.id, correction: correctionEvidence.request.id, return: credit.id, browserForms: { original: originalFormEvidence, correction: correctionFormEvidence }, fileSha256: fileHash },
          checks:
            "real Auth, database, Storage, supplier creation/duplicate detection/exact replay, receipt/replay/variants/returns/kept-unit correction/original+correction+return evidence replay, private byte hashes and browser form upload/link/reload/role/CSRF/responsive",
        },
        null,
        2,
      ),
    );
    await writeFile(`${output}/local-functional-state-proofs.json`, JSON.stringify({
      schema: 1,
      boundary: "Actual isolated local browser → authenticated APIs → local Auth/Postgres/private Storage, fictional data, no substituted API responses. Functional evidence does not certify visual parity.",
      states: [
        { figmaNode: "2387:6041", screenshot: "local-manual-new-supplier-390.png", draftId: manualDraft.id, supplierId: manualSupplierRecord.id, actions: ["Open Supplier from empty manual Purchase details", "Add new supplier", "Fill fictional name, phone and address; leave GSTIN unknown", "Submit actual supplier form"], assertions: ["Blank name disables save", "Actual request UUID equals saved Supplier Master identity", "Exact form request replay returns original identity", "No Purchase, stock, accounting, payment or finance outbox changes"], fixtureNote: "Source sample name/phone/address replaced with unique fictional values; GSTIN remains blank as in source. Device status is preview-only." },
        { figmaNode: "2387:6054", screenshot: "local-manual-new-supplier-selected-390.png", draftId: manualDraft.id, supplierId: manualSupplierRecord.id, actions: ["Return from successful new-supplier form to manual Purchase details", "Read actual durable draft", "Reload actual page"], assertions: ["New Supplier Master ID/name/phone/address persist in same empty draft", "Pending supplier-create request cleared", "Blank invoice number/date remain blank and Add invoice item stays disabled", "No Unregistered inference for missing GSTIN", "No standalone Draft status per later handoff D05"], fixtureNote: "Exact newly created supplier-selected manual state with no invoice source and no items. Copied Draft text is deliberately removed by accepted handoff D05." },
        { figmaNode: "2387:8335", screenshot: "local-purchase-records-390.png", purchaseId: purchase, actions: ["Read actual recordsOnly summary API after partial receipt", "Open /more/purchases route", "Read actual persisted invoice and supplier in canonical record link", "Open that record"], assertions: ["Source summary retains original five invoiced pieces and full525 liability despite two initially received pieces", "Recorded-only Purchase records list and actual invoice row visible", "Empty manual draft omitted", "No Draft status or unrelated search toolbar", "Matched link opens read-only Purchase details, actual return/correction details and exact canonical Purchase recorded ID", "Invalid flag combinations400 and foreign branch/read-only role403"], fixtureNote: "Fictional recorded invoices and suppliers replace source sample records; actual local persisted rows are displayed." },
      ],
    }, null, 2));
    console.log(
      "PASS real local full stack: login, supplier creation/duplicate detection/exact replay, saved draft, preview/confirm, partial stock + full liability, receiving replay, supplier/article grouping across colours, source return + replay, kept-unit correction + later corrected return, immutable stock, private Storage hashes + separate original/correction/return evidence replay and actual browser form upload/link/reload, role/CSRF/stale guards and responsive actual UI.",
    );
  } finally {
    await browser.close();
    await db.end();
  }
}
void main().catch((error) => {
  // Playwright request diagnostics include auth cookies; never print that log.
  console.error(`${acceptanceStage}: ${error instanceof Error?error.message.split('\n')[0]:'Local Purchase acceptance failed'}`);
  if (String(error?.message||"").includes("strict mode violation")) console.error(error.message);
  if (error?.matcherResult) console.error(JSON.stringify({ assertion: error.matcherResult.message, actual: error.matcherResult.actual, expected: error.matcherResult.expected, testFrames: String(error.stack||"").split("\n").filter(line=>line.includes("scripts/purchase-local-e2e.ts")) }, null, 2));
  process.exitCode = 1;
});
