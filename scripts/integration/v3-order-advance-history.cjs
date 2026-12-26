/** A real local owner opens an initial order receipt and cancels both aftercare choices. */
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { Client } = require("pg");
const { expect } = require("@playwright/test");
const { base, openLocalOwner } = require("./v3-local-owner.cjs");

async function main() {
  const [configFile, output] = process.argv.slice(2);
  assert(configFile && output);
  const config = JSON.parse(await fs.readFile(configFile));
  assert(["127.0.0.1:55722", "127.0.0.1:56072"].includes(new URL(config.DB_URL).host));
  const { branch, context, browser } = await openLocalOwner(
    configFile,
    "Advance",
  );
  const db = new Client({ connectionString: config.DB_URL });
  try {
    await db.connect();
    const auth = await context.request.get(base + "/api/auth/me");
    assert.equal(auth.status(), 200);
    const group = (await auth.json()).user.businessId;
    const customer = randomUUID(),
      product = randomUUID(),
      orderId = randomUUID();
    await db.query(
      "insert into customers(id,business_group_id,name) values($1,$2,'Aditi Sharma')",
      [customer, group],
    );
    await db.query(
      "insert into products(id,business_group_id,title,sku,status,current_entity_id,price) values($1,$2,'Cotton kurta',$3,'active',$4,1050)",
      [product, group, product, branch],
    );
    const date = (
      await db.query(
        "select (now() at time zone 'Asia/Kolkata')::date::text as today",
      )
    ).rows[0].today;
    const order = {
      id: orderId,
      entity: branch,
      reference: "",
      revision: 0,
      status: "open",
      customer: { id: customer, name: "Aditi Sharma", phone: "" },
      neededBy: "",
      lines: [
        {
          id: randomUUID(),
          kind: "ready",
          productId: product,
          name: "Cotton kurta",
          code: product,
          colour: "Navy",
          quantity: 4,
          unit: "pcs",
          estimatedRate: 1050,
          fulfilment: "Ready",
          instructions: "",
        },
      ],
      initialAdvance: {
        amount: 3000,
        method: "UPI",
        reference: "LOCAL-INITIAL",
        date,
        received: true,
      },
    };
    const created = await context.request.post(base + "/api/sales/orders", {
      data: { entity: branch, operation: randomUUID(), action: "save", order },
    });
    const result = await created.json();
    assert(
      created.ok(),
      "Initial order save: " + (result.error || created.status()),
    );
    const params = new URLSearchParams({
      entity: branch,
      order: orderId,
      management: "1",
      offset: "0",
    });
    async function read() {
      const res = await context.request.get(
        base + "/api/sales/advance-aftercare?" + params,
      );
      assert.equal(res.status(), 200);
      return res.json();
    }
    const before = await read();
    assert.equal(before.received, 3000);
    assert.equal(before.remaining, 3000);
    assert.equal(before.events.length, 1);
    const page = await context.newPage(),
      errors = [],
      captures = [],
      writes = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (r) => {
      if (
        r.method() === "POST" &&
        new URL(r.url()).pathname.startsWith("/api/sales/")
      )
        writes.push(new URL(r.url()).pathname);
    });
    await fs.mkdir(output, { recursive: true });
    async function capture(node, target) {
      await expect(target).toBeVisible({ timeout: 30000 });
      await page.evaluate(async () => {
        await document.fonts.ready;
        if (document.activeElement instanceof HTMLElement)
          document.activeElement.blur();
      });
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth > innerWidth,
        ),
        false,
      );
      const file = node.replace(":", "-") + ".png";
      await page.screenshot({
        path: path.join(output, file),
        animations: "disabled",
      });
      captures.push({
        node,
        file,
        route: new URL(page.url()).pathname + "?view=advance",
      });
    }
    const button = (name) => page.getByRole("button", { name, exact: true });
    await page.goto(
      base +
        "/sales/orders/fulfilment?" +
        new URLSearchParams({ id: orderId, entity: branch, view: "advance" }),
    );
    await expect(page.locator(".advance-ledger-summary dd")).toHaveText(
      ["₹3,000", "₹3,000"],
      { timeout: 30000 },
    );
    await expect(
      page.locator(".tf-task-header").filter({ hasText: "Order advance" }),
    ).toContainText("Aditi Sharma");
    await capture("2959:31931", button("Manage advance"));
    await page.getByRole("button", { name: /Advance received/ }).click();
    await expect(page.locator(".advance-ledger-detail")).toContainText(
      "LOCAL-INITIAL",
    );
    await button("Manage advance").click();
    const manage = page.getByRole("dialog", {
      name: "Manage advance",
      exact: true,
    });
    await capture(
      "2959:31984",
      manage.getByRole("button", { name: /Refund advance/ }),
    );
    for (const [choice, heading] of [
      ["Refund advance", "Refund advance"],
      ["Transfer advance", "Transfer advance"],
    ]) {
      await manage.getByRole("button", { name: new RegExp(choice) }).click();
      await expect(
        page.getByRole("heading", { name: heading, exact: true }),
      ).toBeVisible();
      await button("Back").click();
      if (choice === "Refund advance") await button("Manage advance").click();
    }
    await button("Done").click();
    await expect(page).toHaveURL(
      new RegExp("id=" + orderId + ".*view=progress"),
    );
    const after = await read();
    assert.equal(after.snapshot, before.snapshot);
    assert.deepEqual(after.events, before.events);
    assert.deepEqual(writes, []);
    assert.deepEqual(errors, []);
    await fs.writeFile(
      path.join(output, "captures.json"),
      JSON.stringify(captures, null, 2),
    );
    console.log(
      "PASS authenticated initial ₹3,000 UPI receipt, original order and customer, receipt reference, refund and transfer cancellation, unchanged source snapshot and zero writes from history.",
    );
  } finally {
    await db.end();
    await browser.close();
  }
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
