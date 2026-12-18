/** Operate on a newly registered synthetic merchant through production HTTP entry points. */
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { blankJob } = require("../../lib/production/workspace.ts");

async function firstTransactions({ post, get, saveDraft, admin, must, owner, supplier, customer, product, record }) {
  const { branch, location, group, business, actor } = owner;
  const code = product.metadata.business_product_code;
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  const details = await get("/api/workspace/business-details?entity=" + branch);
  const setup = await post("/api/workspace/business-details", {
    entity: branch, operationId: randomUUID(), revision: details.profile.revision,
    profile: {
      ...details.profile, legalName: "Synthetic CSV Atelier", address: "Synthetic billing address, Pune",
      state: "27", gstStatus: "Registered", gstin: "27AAACF1234A1Z3", reviewRegistration: "regular", defaultGodown: location,
    },
  });
  assert.equal(setup.profile.registrationKind, "regular");
  await record("branch GST registration and default godown saved through Business details");

  const document = {
    id: randomUUID(), form: "pe", conf: {}, history: [],
    h: {
      item_identity_version: 3, purchase_receiving_version: 1, company_entity_id: branch,
      godown: location, party: supplier, supplier_name: "Synthetic Mill", purchase_supplier_state: "matched",
      bill_no: "CSV-FIRST-" + randomUUID().slice(0, 8), date, purchase_manual_entry: true,
      physical_receipt_confirmed: true, tax_treatment: "cgst_sgst", reverse: false,
    },
    lines: [{
      id: randomUUID(), pid: product.id, selectedProductId: product.id, name: product.title, code, supplierCode: "SYN-01",
      category: product.category, qty: 3, receivedQty: 3, unit: "pcs", rate: 40, gst: 5, hsn: "620442",
      receiptPartitions: JSON.stringify([{ id: "receiving", colour: "Blue", size: "L", quantity: 3, location }]),
    }],
  };
  const prepared = (await post("/api/purchase-invoices/identity", { document })).document;
  await saveDraft({
    key: ["threadflo:draft:v1", business, actor, branch, "pe", prepared.id].join(":"),
    businessId: business, savedAt: Date.now(), doc: prepared,
  });
  const posted = await post("/api/purchase-invoices/share-post", { document: prepared });
  assert.equal(posted.stage, "posted");
  assert.equal(posted.document.lines[0].pid, product.id);
  const pieces = must(await admin.from("inventory_units").select("*").eq("product_id", product.id).eq("location_id", location).eq("status", "in_stock"));
  assert.equal(pieces.reduce((sum, piece) => sum + Number(piece.quantity), 0), 3);
  await record("first purchase posts and receives three physical pieces against the imported item");

  const reviewed = await post("/api/products/" + product.id + "/tax-profile", {
    id: randomUUID(), effectiveFrom: date, status: "approved", hsn: "620442", category: product.category,
    description: "Synthetic woven cotton garment", form: "finished garment", construction: "woven", fibre: "cotton",
    rule: "apparel", treatment: "standard", source: "manual", reference: "Synthetic fixture",
    evidence: "Reviewed synthetic source document for local merchant acceptance.",
  });
  const profile = reviewed?.profile || reviewed;
  const saleId = randomUUID(), saleLine = randomUUID(), time = new Date().toISOString(), piece = pieces[0], rate = 75;
  const visit = {
    id: saleId, revision: 0, status: "active", createdAt: time, updatedAt: time, operator: actor,
    document: { id: saleId, form: "si", conf: {}, history: [],
      h: {
        date, acc_date: date, company_entity_id: branch, godown: location, tax_inclusive: true, supply_mode: "pickup",
        sale_type: "Retail", party: customer, customer_name: "Synthetic Buyer", customer_context: "staff", mobile: "9876501234",
        retail_workflow_version: 1, gst_reviewed: true,
      },
      lines: [{
        id: saleLine, pid: product.id, name: product.title, code, qty: 1, unit: "pcs", rate, stockId: piece.id,
        stockBarcode: piece.barcode, stockRevision: Number(piece.metadata?.pieceRevision || 0),
        pieceColour: piece.metadata?.pieceColour, priceKnown: true, tax_profile: JSON.stringify(profile),
        handover: "Take now", handoverExplicit: true,
      }],
    },
    context: { buyingFor: "", age: "", occasion: "", budget: "" }, reactions: {}, requests: [],
    filters: { query: "", category: "", occasion: "", liked: false, maxPrice: "" }, view: "bill", scroll: 0,
    payments: [{ id: randomUUID(), mode: "Cash", amount: rate }], credits: [], noPurchaseReason: "",
  };
  const sale = await post("/api/sales/visits", { id: saleId, revision: 0, eventId: randomUUID(), action: "confirm", document: visit, payload: {} });
  assert.equal(sale.status, "confirmed");
  assert.equal(Number(sale.paid), rate);
  assert(sale.invoice_number);
  await record("first sale issues a real invoice and records cash payment");

  const returnCommand = {
    id: saleId, revision: sale.revision, eventId: randomUUID(), action: "return",
    payload: {
      location, accountingDate: date, outcome: "Store credit",
      returnAllocation: { version: 1, dueBefore: 0, returnValue: rate, balanceReduction: 0, excess: rate },
      lines: [{ id: sale.lines[0].id, quantity: 1, condition: "Sellable", disposition: "Back to sale", checked: true }],
    },
  };
  for (const offset of [-1, 1]) {
    const invalid = new Date(date + "T12:00:00Z");
    invalid.setUTCDate(invalid.getUTCDate() + offset);
    await assert.rejects(post("/api/sales/visits", {
      ...returnCommand, eventId: randomUUID(),
      payload: { ...returnCommand.payload, accountingDate: invalid.toISOString().slice(0, 10) },
    }), /400 Choose an accounting date/);
  }
  const postReturn = () => post("/api/sales/visits", returnCommand);
  const returned = await postReturn();
  assert.equal(Number(returned.returned), rate);
  // The client lost its acknowledgement. Independent retries use the durable event ID.
  const retries = await Promise.all([postReturn(), postReturn()]);
  for (const retry of retries) assert.equal(Number(retry.returned), rate);
  const resolutions = must(await admin.from("sales_return_resolutions")
    .select("quantity,amount,credit_remaining").eq("event_id", returnCommand.eventId));
  assert.deepEqual(resolutions.map(row => [Number(row.quantity), Number(row.amount), Number(row.credit_remaining)]),
    [[1, rate, rate]]);
  await record("return date guards, concurrent acknowledgement retries and single persisted credit");
  await record("return creates the recorded return and store-credit resolution");

  const worker = randomUUID();
  function command(id, revision, action, payload = {}, document) {
    return post("/api/production/workspace", {
      entity: branch, command: { id, revision, action, payload, document, operationId: randomUUID() },
    });
  }
  await command(worker, 0, "worker", { name: "Synthetic Job Worker", phone: "+12025550108", workTypes: ["Embroidery"] });
  const stock = pieces.find(candidate => candidate.id !== piece.id);
  assert(stock, "another received piece available for Production");
  const job = blankJob(randomUUID(), branch, time);
  const input = { id: randomUUID(), stockId: stock.id, productId: product.id, name: product.title, code,
    unit: "pcs", quantity: 1, used: 0, unused: 0, scrap: 0, loss: 0 };
  Object.assign(job, {
    worker, source: location, process: "Embroidery", inputs: [input],
    rate: { status: "agreed", rate: 20, basis: "accepted", due: "acceptance", approved: 0, version: 1 },
  });
  const draft = (await command(job.id, 0, "save", {}, job)).job;
  const issued = (await command(job.id, draft.revision, "issue")).job;
  const received = (await command(job.id, issued.revision, "receive", {
    location, lines: [{ outputId: input.id, quantity: 1, held: 0 }],
  })).job;
  assert.equal(received.status, "completed");
  assert(must(await admin.from("job_receive_records").select("id").eq("job_id", job.id)).length);
  await record("first Production issue and receipt reuse the received physical piece");
}

module.exports = { firstTransactions };
