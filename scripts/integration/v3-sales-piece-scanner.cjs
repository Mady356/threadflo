const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { expect: assertions } = require("@playwright/test");
const expect = assertions.configure({ timeout: 30000 });

exports.verify = async function ({
  base,
  page,
  capture,
  db,
  context,
  purchaseId,
  branch,
  location,
  output,
  signIn,
  actor,
}) {
  const rows = async () =>
    (
      await db.query(
        "select id,barcode,product_id,status,quantity from inventory_units where company_entity_id=$1 and location_id=$2 and metadata->>'purchaseId'=$3 order by id",
        [branch, location.id, purchaseId],
      )
    ).rows;
  const before = await rows();
  assert.equal(before.length, 4);
  const legacy = {
    id: randomUUID(),
    productId: randomUUID(),
    barcode: "FICBARA0001",
    name: "Fictional saree A",
  };
  await db.query(
    "insert into products(id,title,sku,business_group_id,current_entity_id,status,metadata) values($1,$2,'FIC-A-01',$3,$4,'active',$5)",
    [legacy.productId, legacy.name, actor.businessId, branch, { unit: "pcs" }],
  );
  await db.query(
    "insert into inventory_units(id,barcode,product_id,company_entity_id,location_id,quantity,status,sku,metadata) values($1,$2,$3,$4,$5,3,'in_stock','FIC-A-01',$6)",
    [
      legacy.id,
      legacy.barcode,
      legacy.productId,
      branch,
      location.id,
      { unit: "pcs" },
    ],
  );
  const allStock = async () =>
    (
      await db.query(
        "select id,barcode,product_id,location_id,quantity,status from inventory_units where company_entity_id=$1 order by id",
        [branch],
      )
    ).rows;
  const initialStock = await allStock();
  await require("./scanner-release-database.cjs").upgrade({
    db,
    before,
    purchaseId,
    branch,
    location,
    output,
  });
  const printed = require("./scanner-release-labels.cjs");
  const original = await printed.issuedLabel({
    db,
    actor,
    location,
    base,
    page,
    context,
    purchaseId,
    before,
    output,
  });
  assert(original);
  const visit = randomUUID();
  const authorized = await context.request.get(
    base +
      "/api/sales/pieces?" +
      new URLSearchParams({
        entity: branch,
        location: location.id,
        barcode: original.barcode,
      }),
  );
  assert.equal(authorized.status(), 200);
  const [piece] = (await authorized.json()).pieces;
  assert.equal(piece.id, original.id);
  assert.equal(piece.serialized, true);
  assert.equal(piece.colour, "Navy");
  const product = (
    await db.query("select title from products where id=$1", [
      original.product_id,
    ])
  ).rows[0];
  assert(product?.title);
  await printed.reviewDestinations({
    base,
    page,
    db,
    actor,
    branch,
    location,
    original,
    product,
    legacy,
    output,
  });
  assert(piece.size, "The purchased variant has a recorded size");
  const saved = async () =>
    (
      await db.query(
        "select document from sales_visits where id=$1 and company_entity_id=$2",
        [visit, branch],
      )
    ).rows[0]?.document?.document?.lines || [];
  const enter = page.getByRole("button", {
    name: "Scan sales item",
    exact: true,
  });
  // Leave the issued job through the same module navigation used on a phone.
  const navEvents = [];
  const onNavigation = (frame) => {
    if (frame === page.mainFrame()) navEvents.push(["document", new URL(frame.url()).pathname]);
  };
  const onResponse = (response) => {
    const path = new URL(response.url()).pathname;
    if (path === "/sales" || path === "/production") navEvents.push([response.status(), path]);
  };
  const onFailure = (request) => navEvents.push([request.failure()?.errorText, new URL(request.url()).pathname]);
  page.on("framenavigated", onNavigation);
  page.on("response", onResponse);
  page.on("requestfailed", onFailure);
  try {
    // The CI dev server compiles Sales on demand. Exercise the actual module link after it is ready.
    const salesRoute = await context.request.get(base + "/sales");
    assert.equal(salesRoute.status(), 200);
    await page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("link", { name: "Sales", exact: true })
      .click();
    await expect(page).toHaveURL((url) => url.pathname === "/sales", { timeout: 60000 });
    await expect(enter).toBeVisible({ timeout: 30000 });
  } catch (error) {
    await require("node:fs/promises").writeFile(
      require("node:path").join(output, "module-navigation.json"),
      JSON.stringify(navEvents, null, 2),
    );
    throw error;
  } finally {
    page.off("framenavigated", onNavigation);
    page.off("response", onResponse);
    page.off("requestfailed", onFailure);
  }
  await page.goto(base + "/sales?visit=" + visit);
  await expect(page).toHaveURL((url) => url.searchParams.get("visit") === visit);
  const scanner = page.getByRole("dialog", {
    name: "Scan for Sales",
    exact: true,
  });
  const field = scanner.getByRole("textbox", {
    name: "Label or item code",
    exact: true,
  });
  const action = (name) => scanner.getByRole("button", { name, exact: true });
  const add = action("Add to sale");
  const cartBar = page.getByRole("button", { name: /View cart/i });
  const find = async (value) => {
    await field.fill(value);
    await action("Find").click();
  };
  await enter.click();
  await find(legacy.barcode);
  await expect(scanner).toContainText("Stock lot found");
  await action("Choose stock").click();
  await action("Select " + legacy.barcode).click();
  await expect(scanner).toContainText("Stock lot selected");
  await expect(add).toBeEnabled();
  await action("Close scanner").click();
  assert.deepEqual(await allStock(), initialStock);
  assert.deepEqual(await saved(), []);
  await enter.click();
  const unknown = "UNMATCHED-" + randomUUID();
  await find(unknown);
  await expect(scanner).toContainText(/code not found|unknown code/i);
  await expect(field).toHaveValue(unknown);
  await expect(add).toHaveCount(0);
  await find(original.barcode);
  await expect(add).toBeEnabled();
  await expect(scanner).toContainText(product.title);
  await expect(scanner).toContainText(original.barcode);
  await expect(scanner).toContainText("CK18-NV-L");
  await expect(
    scanner.getByText(`Piece · ${original.barcode} · Size ${piece.size}`, {
      exact: true,
    }),
  ).toBeVisible();
  await expect(scanner).toContainText(/camera paused/i);
  await capture(
    "3022:1507",
    "Eligible permanent piece from a posted Purchase, reviewed before adding",
    add,
  );
  await action("Close scanner").click();
  await expect(scanner).toHaveCount(0);
  await expect(cartBar).toHaveCount(0);
  assert.deepEqual(await saved(), []);

  await enter.click();
  await find(original.barcode);
  await expect(add).toBeEnabled();
  await field.fill(before.find((row) => row.id !== original.id).barcode);
  await expect(add).toHaveCount(0);
  assert.deepEqual(await saved(), []);
  await find(original.barcode);
  let committedResponsesLost = 0;
  const saves = [];
  page.on("request", (request) => {
    if (
      new URL(request.url()).pathname === "/api/sales/visits" &&
      request.method() === "POST"
    )
      saves.push(request.postDataJSON().eventId);
  });
  await page.route("**/api/sales/visits", async (route) => {
    if (route.request().method() !== "POST" || committedResponsesLost)
      return route.continue();
    const committed = await route.fetch({ maxRetries: 0 });
    assert.equal(committed.status(), 200);
    committedResponsesLost++;
    await route.abort("connectionreset");
  });
  await add.click();
  await expect(action("Check saved result")).toBeVisible();
  await action("Check saved result").click();
  await expect(
    scanner.getByRole("heading", { name: "Added", exact: true }),
  ).toBeVisible();
  assert.equal(committedResponsesLost, 1);
  assert.equal(saves.length, 1);
  await expect(scanner).toContainText(original.barcode);
  await find(original.barcode);
  await expect(scanner).toContainText(/already in (?:this |the )?sale/i);
  await expect(add).toHaveCount(0);
  await action("Close scanner").click();
  await expect(cartBar.first()).toBeVisible();
  const persistedLines = async () =>
    (await saved()).map((line) => ({
      stock: line.stockId,
      barcode: line.stockBarcode,
      product: line.pid,
      quantity: Number(line.qty),
    }));
  const expected = [
    {
      stock: original.id,
      barcode: original.barcode,
      product: original.product_id,
      quantity: 1,
    },
  ];
  await expect.poll(persistedLines, { timeout: 30000 }).toEqual(expected);
  await page.reload();
  await expect(cartBar.first()).toBeVisible();
  assert.deepEqual(await persistedLines(), expected);
  const fresh = await context
    .browser()
    .newContext({ viewport: { width: 390, height: 844 } });
  try {
    await signIn(fresh);
    const next = await fresh.newPage();
    await next.goto(base + "/sales?visit=" + visit);
    await expect(
      next.getByRole("button", { name: /View cart/i }).first(),
    ).toBeVisible({ timeout: 30000 });
    await next
      .getByRole("button", { name: "Scan sales item", exact: true })
      .click();
    const dialog = next.getByRole("dialog", { name: "Scan for Sales" });
    await dialog
      .getByRole("textbox", { name: "Label or item code" })
      .fill(original.barcode);
    await dialog.getByRole("button", { name: "Find", exact: true }).click();
    await expect(dialog).toContainText(/already in (?:this |the )?sale/i);
    await next.screenshot({
      path: require("node:path").join(output, "fresh-session-duplicate.png"),
    });
  } finally {
    await fresh.close();
  }
  assert.equal(saves.length, 1);
  assert.deepEqual(await persistedLines(), expected);
  assert.deepEqual(await allStock(), initialStock);
  assert.deepEqual(await rows(), before);
  await require("node:fs/promises").writeFile(
    require("node:path").join(output, "connected-sale.json"),
    JSON.stringify(
      {
        purchaseId,
        visit,
        barcode: original.barcode,
        legacyLot: legacy.barcode,
        committedResponsesLost,
        saveRequests: saves.length,
        freshSignIn: true,
        lines: expected,
        inventoryRowsUnchanged: initialStock.length,
      },
      null,
      2,
    ) + "\n",
  );
  console.log(
    "PASS reviewed and added one original purchased barcode to a saved Sales cart. Changing labels and cancellation cleared the review, duplicate add was refused, and original stock was unchanged.",
  );
};
