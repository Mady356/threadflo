const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { expect: assertions } = require("@playwright/test");
const expect = assertions.configure({ timeout: 20000 });

async function readyService(
  { base, context, db, branch, group, location, doc, page, capture },
  price = 1200,
  title = "Blouse alteration",
  browserIntake = false,
) {
  const customer = randomUUID(),
    worker = randomUUID(),
    service = randomUUID();
  let custody = randomUUID();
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
  if (browserIntake) {
    await page.goto(base + "/sales/services?new=1");
    await page.getByRole("button", {name:/Choose customer/}).click();
    await page.getByRole("textbox", {name:"Search by name or phone"}).fill("9800002071");
    await page.getByRole("button", {name:/Meera Shah/}).click();
    await page.getByRole("button", {name:"Use this customer"}).click();
    await page.getByRole("textbox", {name:"Garment",exact:true}).fill("Blue silk blouse");
    await page.getByLabel("Work",{exact:true}).fill("Shorten sleeves");
    await page.getByLabel("Quoted service").fill(String(price));
    await page.getByLabel("Receive at").selectOption(location);
    await capture("2959:32769");
    await page.getByRole("button", {name:"Receive & save service"}).click();
    await expect(page.getByRole("heading",{name:"Received from customer",exact:true})).toBeVisible();
    custody = new URL(page.url()).searchParams.get("id");
    assert(custody);
  } else {
    const received = await transition({
      action: "intake", revision: 0, customer, location, garment: "Blue silk blouse",
      instructions: "Shorten sleeves", quote: price, received: true, serviceLineId: randomUUID(),
    });
    assert.equal(received.custody.stage, "received");
  }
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
  const { tax, service, custody } = await readyService(args,1200,"Sleeve alteration",true);
  const button = (scope,name) => scope.getByRole("button",{name,exact:true});
  await page.goto(base + "/sales/services?id=" + custody);
  const ready = page.getByRole("dialog",{name:"Order details"});
  await expect(ready).toContainText("Work received back from karigar");
  await expect(ready.getByRole("link",{name:/Received back/})).toBeVisible();
  await capture("2959:32824");
  await button(ready,"Service checkout").click();
  await page.getByRole("combobox",{name:"Reviewed service"}).selectOption(service);
  await button(page,"Continue to service checkout").click();
  await button(page,"UPI").click();
  await page.getByRole("spinbutton",{name:"Service amount received"}).fill("1200");
  await button(page,"Done").click();
  await expect(page.getByRole("button",{name:/Received via UPI ₹1,200/})).toBeVisible();
  await button(page,"Cash").click();
  await button(page,"Close").click();
  await expect(page.getByRole("button",{name:/Received via UPI ₹1,200/})).toBeVisible();
  const visitId = new URL(page.url()).searchParams.get("visit");
  await capture("2959:32888");
  await button(page,"Review service invoice").click();
  const review = page.getByRole("dialog",{name:"Review invoice",exact:true});
  await expect(review).toContainText("Received · UPI");
  await expect(review).toContainText("Outstanding₹0");
  await capture("2959:32943");
  await button(review,"Finalize invoice").click();
  const paper = page.getByRole("region",{name:"Issued service invoice"});
  await expect(paper.getByRole("heading",{name:/Service invoice · /})).toBeVisible({timeout:35000});
  await expect(paper).toContainText("UPI received₹1,200");
  await expect(paper).toContainText("Sales Order");
  await capture("2959:32985");
  await button(paper,"Share invoice").click();
  await button(page.getByRole("dialog",{name:"Share invoice"}),"Close").click();
  await button(paper,"Done").click();
  await button(page,"Record garment handover").click();
  const handover = page.getByRole("dialog",{name:"Record handover"});
  await expect(button(handover,"Confirm handover")).toBeEnabled();
  await expect(handover).toContainText("Meera Shah");
  await expect(handover).toContainText("paid");
  await capture("2959:33031");
  await handover.locator("footer").getByRole("button",{name:"Back",exact:true}).click();
  const before = (await db.query("select stage from sales_customer_custody where id=$1",[custody])).rows[0];
  assert.equal(before.stage,"ready");
  await button(page,"Record garment handover").click();
  await button(handover,"Confirm handover").click();
  await expect(page.getByText("Handed over · complete")).toBeVisible();
  const close = await (await context.request.get(base + "/api/sales/custody?" + new URLSearchParams({entity:args.branch,id:custody}))).json();
  assert.equal(close.custody.stage,"handed_over");
  assert.deepEqual(close.events.map(e => e.action).sort(),["handover","intake","issue","receive"]);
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
  await expect(page).toHaveURL(new RegExp("visit=" + visitId));
  const serviceLine = (
    await db.query("select snapshot from sales_visit_lines where visit_id=$1", [
      visitId,
    ])
  ).rows[0].snapshot;
  assert.equal(JSON.parse(serviceLine.tax_profile).id, tax.id);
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
