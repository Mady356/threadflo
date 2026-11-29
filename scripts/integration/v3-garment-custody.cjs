const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { expect: assertions } = require("@playwright/test");
const expect = assertions.configure({ timeout: 20000 });

async function readyService(
  { base, context, db, branch, group, location, doc },
  price = 1200,
  title = "Blouse alteration",
) {
  const customer = randomUUID(),
    worker = randomUUID(),
    custody = randomUUID(),
    service = randomUUID();
  await db.query(
    "insert into customers(id,business_group_id,name,phone,metadata) values($1,$2,'Meera Shah','9800002071',$3)",
    [customer, group, { businessCode: "CUS-204" }],
  );
  await db.query(
    "insert into external_parties(id,business_group_id,name,party_type) values($1,$2,'Ramesh','tailor')",
    [worker, group],
  );
  await db.query(
    "insert into products(id,business_group_id,title,sku,status,current_entity_id,metadata) values($1,$2,$5,$1::uuid::text,'active',$3,$4)",
    [service, group, branch, { unit: "service" }, title],
  );
  const tax = {
    id: randomUUID(),
    effectiveFrom: "2025-09-22",
    status: "approved",
    hsn: "999799",
    description: "Local alteration service fixture",
    category: "service",
    form: "service",
    construction: "",
    fibre: "",
    rule: "fixed",
    treatment: "standard",
    rate: 18,
    source: "manual",
    reference: "Local reviewed service",
    evidence: "Acceptance fixture",
  };
  await db.query("select append_item_tax_profile($1,$2,$3,null)", [
    group,
    service,
    tax,
  ]);
  async function transition(request) {
    const response = await context.request.post(base + "/api/sales/custody", {
      data: { id: custody, entity: branch, operation: randomUUID(), request },
    });
    const body = await response.json();
    assert(
      response.ok(),
      request.action + ": " + (body.error || response.status()),
    );
    return body;
  }
  const received = await transition({
    action: "intake",
    revision: 0,
    customer,
    location,
    garment: "Blue silk blouse",
    instructions: "Shorten sleeves",
    quote: price,
    received: true,
    serviceLineId: randomUUID(),
  });
  assert.equal(received.custody.stage, "received");
  const issued = await transition({
    action: "issue",
    revision: 1,
    karigar: worker,
    confirmed: true,
  });
  assert.equal(issued.custody.stage, "with_karigar");
  assert(issued.issueReceipt.reference);
  const ready = await transition({
    action: "receive",
    revision: 2,
    location,
    confirmed: true,
  });
  assert.equal(ready.custody.stage, "ready");
  const cart = structuredClone(doc);
  cart.id = cart.document.id = randomUUID();
  Object.assign(cart.document.h, {
    party: customer,
    customer_name: "Meera Shah",
    mobile: "9800002071",
    sale_type: "Retail",
  });
  cart.payments = [{ id: randomUUID(), mode: "UPI", amount: price }];
  cart.document.lines = [
    {
      id: randomUUID(),
      pid: service,
      name: title,
      code: service,
      qty: 1,
      unit: "service",
      rate: price,
      custom: true,
      serviceOnly: true,
      sourceCustodyId: custody,
      sourceCustodyRevision: 3,
      custodyGarment: "Blue silk blouse",
      handover: "Collect later",
      handoverExplicit: true,
    },
  ];
  return { cart, transition, tax, service, custody, customer };
}
exports.readyService = readyService;

exports.verify = async function (args) {
  const { db, page, base, context, capture } = args;
  const { cart, transition, tax, service, custody } = await readyService(args);
  const sale = await context.request.post(base + "/api/sales/visits", {
    data: {
      id: cart.id,
      revision: 0,
      eventId: randomUUID(),
      action: "confirm",
      document: cart,
      payload: {},
    },
  });
  const record = await sale.json();
  assert(sale.ok(), record.error || String(sale.status()));
  assert.equal(Number(record.paid), 1200);
  const before = await db.query(
    "select stage,revision from sales_customer_custody where id=$1",
    [custody],
  );
  assert.equal(before.rows[0].stage, "ready");
  const close = await transition({
    action: "handover",
    revision: before.rows[0].revision,
    confirmed: true,
  });
  assert.equal(close.custody.stage, "handed_over");
  assert.deepEqual(close.events.map((e) => e.action).sort(), [
    "handover",
    "intake",
    "issue",
    "receive",
  ]);
  await page.goto(base + "/sales/services?id=" + custody);
  await expect(
    page.getByText("Blue silk blouse", { exact: true }).first(),
  ).toBeVisible();
  await expect(page.getByText(/₹1,200 paid/i).first()).toBeVisible();
  const screen = page.getByRole("dialog", {
    name: "Order details",
    exact: true,
  });
  await expect(screen).toContainText("Handed over · complete");
  await expect(screen).toContainText("Customer-owned · 1 garment");
  await expect(screen).toContainText("Meera Shah");
  await capture("2959:33067");
  await screen.getByRole("link", { name: /Custody history/ }).click();
  await expect(
    page.getByRole("heading", { name: "Service history", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: /Open worker custody receipt/ }),
  ).toBeVisible();
  await page.goto(base + "/sales/services?id=" + custody);
  await screen.getByRole("link", { name: /Service invoice/ }).click();
  await expect(page).toHaveURL(new RegExp("visit=" + cart.id));
  const serviceLine = (
    await db.query("select snapshot from sales_visit_lines where visit_id=$1", [
      cart.id,
    ])
  ).rows[0].snapshot;
  assert.deepEqual(JSON.parse(serviceLine.tax_profile), { id: tax.id });
  const stock = (
    await db.query(
      "select count(*)::int as pieces from inventory_units where product_id=$1",
      [service],
    )
  ).rows[0];
  assert.equal(stock.pieces, 0);
  console.log(
    "PASS original customer-owned blouse, worker custody receipt, return to store, ₹1,200 paid UPI invoice, and separate physical handover record.",
  );
};
