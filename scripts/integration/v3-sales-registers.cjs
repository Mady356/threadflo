/** Signed-in register navigation and draft editing against the isolated local application. */
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const { Client } = require("pg");
const { expect: assertions } = require("@playwright/test");
const { base, openLocalOwner } = require("./v3-local-owner.cjs");
const expect = assertions.configure({ timeout: 30000 });

async function main() {
  const [configFile, output] = process.argv.slice(2);
  const config = JSON.parse(await fs.readFile(configFile));
  assert.equal(new URL(config.DB_URL).host, "127.0.0.1:55722");
  const { branch, browser, context } = await openLocalOwner(
    configFile,
    "Registers",
  );
  const db = new Client({ connectionString: config.DB_URL });
  try {
    await db.connect();
    const me = await context.request.get(base + "/api/auth/me");
    assert.equal(me.status(), 200);
    const group = (await me.json()).user.businessId;
    const location = (
      await db.query(
        "select id from inventory_locations where company_entity_id=$1 and business_group_id=$2 order by id limit 1",
        [branch, group],
      )
    ).rows[0].id;
    const page = await context.newPage();
    const captures = [],
      errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await fs.mkdir(output, { recursive: true });
    const button = (name) => page.getByRole("button", { name, exact: true });
    async function capture(node, target) {
      await expect(target).toBeVisible();
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all(Array.from(document.images).filter(img => img.getBoundingClientRect().width).map(img => img.decode().catch(() => {})));
        document.activeElement?.blur();
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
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
      captures.push({ node, file, route: new URL(page.url()).pathname });
    }
    await page.goto(base + "/sales/drafts");
    await capture(
      "2956:27366",
      page.getByText("No saved drafts. Save a sale as a draft to finish it later.", { exact: true }),
    );
    const product = randomUUID(),
      customer = randomUUID(),
      orderId = randomUUID();
    await db.query(
      "insert into products(id,business_group_id,title,sku,status,current_entity_id,price) values($1,$2,'Cotton kurta',$3,'active',$4,1050)",
      [product, group, product, branch],
    );
    await db.query(
      "insert into customers(id,business_group_id,name) values($1,$2,'Meera Textiles')",
      [customer, group],
    );
    await db.query("update inventory_locations set name='Main Godown' where id=$1 and company_entity_id=$2", [location, branch]);
    await db.query("update products set category='Kurtas' where id=$1 and business_group_id=$2", [product, group]);
    for (const [title, category, price] of [["Kids shirt", "Shirts", 800], ["Printed dupatta", "Dupattas", null]]) {
      const id = randomUUID();
      await db.query("insert into products(id,business_group_id,title,sku,status,current_entity_id,price,category) values($1,$2,$3,$6,'active',$4,$7,$5)", [id, group, title, branch, category, id, price]);
    }
    await page.goto(base + "/sales");
    const items = page.locator(".wf-catalogue-grid");
    const reviewPrice = button("Review price for Printed dupatta");
    await expect(items).toContainText("Cotton kurta");
    await expect(reviewPrice).toBeVisible();
    await expect(page.getByRole("button", {name:/^Draft Sales/})).toHaveCount(0);
    await expect(page.getByRole("button", {name:/View cart/})).toHaveCount(0);
    await capture("2956:26634", reviewPrice);
    await page.goto(base + "/sales/drafts");
    const savedAt = new Date().toISOString();
    async function save(route, data) {
      const r = await context.request.post(base + route, { data });
      assert(
        r.ok(),
        route + " " + r.status() + " " + (r.ok() ? "" : (await r.json()).error),
      );
      return r.json();
    }
    let walkInVisit;
    for (const [index, name] of [
      "Meera Textiles",
      "Walk-in · Sale 03",
    ].entries()) {
      const id = randomUUID(),
        date = savedAt.slice(0, 10);
      if (index) walkInVisit = id;
      const doc = {
        id,
        revision: 0,
        status: "active",
        createdAt: savedAt,
        updatedAt: savedAt,
        operator: "Fictional owner",
        document: {
          id,
          form: "si",
          h: {
            retail_workflow_version: 1,
            company_entity_id: branch,
            godown: location,
            from: location,
            party: index ? "" : customer,
            customer_name: index ? "" : "Meera Textiles",
            draft_name: name,
            draft_state: "parked",
            date,
            acc_date: date,
            sale_type: "Retail",
            tax_inclusive: true,
          },
          lines: [
            {
              id: randomUUID(),
              pid: product,
              name: "Cotton kurta",
              code: product,
              qty: index ? 2 : 3,
              unit: "pcs",
              rate: index ? 1050 : 910,
            },
          ],
          conf: {},
          history: [],
        },
        context: { buyingFor: "", age: "", occasion: "", budget: "", note: "" },
        reactions: {},
        requests: [],
        filters: {
          query: "",
          category: "",
          occasion: "",
          liked: false,
          maxPrice: "",
        },
        view: "items",
        scroll: 0,
        payments: [],
        noPurchaseReason: "",
      };
      await save("/api/sales/visits", {
        id,
        revision: 0,
        eventId: randomUUID(),
        action: "save",
        document: doc,
      });
      const saved = await db.query(
        "update sales_visits set updated_at=$1 where id=$2 and business_id=$3 and company_entity_id=$4",
        [index ? "2026-11-19T05:02:00Z" : "2026-11-20T05:45:00Z", id, group, branch],
      );
      assert.equal(saved.rowCount, 1);
    }
    await page.reload();
    await expect(
      page.getByText("2 saved drafts", { exact: true }),
    ).toBeVisible();
    await capture("2956:27323", button("Open Meera Textiles"));
    await expect(button("Open Meera Textiles")).toContainText("3 pcs · 20 Nov, 11:15 AM");
    await expect(button("Open Walk-in · Sale 03")).toContainText("2 pcs · 19 Nov, 10:32 AM");
    await button("Rename").click();
    await button("Rename Walk-in · Sale 03").click();
    const draftName = page.getByLabel("Draft name", { exact: true });
    await expect(draftName).toHaveValue("Walk-in · Sale 03");
    await draftName.fill("Walk-in · evening pickup");
    await capture("2960:33367", draftName);
    await button("Save name").click();
    await capture("2960:33375", button("Open Walk-in · evening pickup"));
    await button("Scan draft or customer").click();
    const manual = page.getByPlaceholder("Type a draft label or customer name");
    await manual.fill("evening pickup");
    await manual.press("Enter");
    await expect(
      page.getByText("1 matching draft", { exact: true }),
    ).toBeVisible();
    await button("Open Walk-in · evening pickup").click();
    await expect(page).toHaveURL(new RegExp("visit=" + walkInVisit));
    const order = {
      id: orderId,
      entity: branch,
      reference: "",
      revision: 0,
      status: "open",
      customer: { id: customer, name: "Meera Textiles", phone: "" },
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
    };
    await save("/api/sales/orders", {
      entity: branch,
      operation: randomUUID(),
      action: "save",
      order,
    });
    await page.goto(base + "/sales/orders");
    const link = page
      .locator("a.so-order-row")
      .filter({ hasText: "Meera Textiles" });
    await capture("2956:27156", link);
    assert.equal(
      await link.getAttribute("href"),
      "/sales/orders/fulfilment?id=" + orderId + "&entity=" + branch,
    );
    await link.click();
    await expect(page).toHaveURL(new RegExp("id=" + orderId));
    await page.goto(base + "/sales?visit=" + walkInVisit);
    await expect(items).toContainText("Cotton kurta");
    await expect(items).toContainText("Printed dupatta");
    await expect(reviewPrice).toBeVisible();
    await capture("2956:26737", page.getByRole("button", { name: /View cart/ }));
    await reviewPrice.click();
    const detail = page.getByRole("region", {name: "Product details"});
    await expect(detail).toContainText("Printed dupatta");
    await button("Back to Sell").click();
    await expect(items).toBeVisible();
    await button("Filter sales inventory").click();
    const filters = page.getByRole("dialog", {name:"Filters",exact:true});
    await expect(filters).toContainText("Main Godown");
    await capture("2956:27137", filters);
    await filters.screenshot({ path: path.join(output, "2956-27137-panel.png"), animations: "disabled" });
    await filters.getByRole("button",{name:/^Category/}).click();
    const category = page.getByRole("dialog",{name:"Category",exact:true});
    const kurtas = category.getByRole("button",{name:"Kurtas",exact:true});
    await kurtas.click();
    await expect(kurtas).toHaveAttribute("aria-pressed","true");
    await expect(category.getByRole("button",{name:"Shirts",exact:true})).toBeVisible();
    await expect(category.getByRole("button",{name:"Dupattas",exact:true})).toBeVisible();
    await capture("2956:27148", category);
    await category.screenshot({ path: path.join(output, "2956-27148-panel.png"), animations: "disabled" });
    await category.getByRole("button",{name:"Show items",exact:true}).click();
    await expect(items.locator(".wf-catalogue-card")).toHaveCount(1);
    await expect(items).toContainText("Cotton kurta");
    await button("Clear filters").click();
    await expect(items).toContainText("Kids shirt");
    assert.deepEqual(errors, []);
    await fs.writeFile(
      path.join(output, "captures.json"),
      JSON.stringify(captures, null, 2),
    );
    console.log(
      "PASS authenticated empty and saved drafts, scoped scan search, rename and resume of the original visit, source order navigation, unpriced item review, and staged category filtering.",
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
