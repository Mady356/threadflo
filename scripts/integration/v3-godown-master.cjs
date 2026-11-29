/** Signed-in location master with real location writes and a seeded local movement. */
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { Client } = require("pg");
const { expect: assertions } = require("@playwright/test");
const { base, openLocalOwner } = require("./v3-local-owner.cjs");
const expect = assertions.configure({ timeout: 45000 });

async function main() {
  const [configFile, output] = process.argv.slice(2);
  assert(
    configFile && output,
    "Supply the isolated Supabase status and screenshot directory",
  );
  const config = JSON.parse(await fs.readFile(configFile));
  assert.equal(new URL(config.DB_URL).host, "127.0.0.1:55722");
  const { branch, browser, context } = await openLocalOwner(
    configFile,
    "Godowns",
  );
  const db = new Client({ connectionString: config.DB_URL });
  try {
    await db.connect();
    await fs.mkdir(output, { recursive: true });
    const actor = (
      await (await context.request.get(base + "/api/auth/me")).json()
    ).user;
    const list = await context.request.get(
      base + "/api/workspace/locations?entity=" + branch,
    );
    assert(list.ok());
    const main = (await list.json()).locations.find(
      (row) => !["transit", "external_party"].includes(row.location_type),
    );
    assert(main, "Workspace seed must provide an internal godown");
    const renamed = await context.request.patch(
      base + "/api/workspace/locations",
      {
        data: {
          id: main.id,
          entity: branch,
          name: "Main Godown",
          note: "",
          revision: main.detail_revision,
        },
      },
    );
    assert(renamed.ok(), (await renamed.json()).error);
    const product = randomUUID(),
      code = "STK-" + product.slice(0,8);
    await db.query("begin");
    await db.query(
      "insert into products(id,business_group_id,current_entity_id,title,sku,internal_code,status,metadata) values($1,$2,$3,'Cotton kurta',$4,$4,'active',$5)",
      [
        product,
        actor.businessId,
        branch,
        code,
        { unit: "pcs", colour: "Navy", size: "M" },
      ],
    );
    await db.query(
      "insert into inventory_units(product_id,quantity,company_entity_id,location_id,status,sku) values($1,2,$2,$3,'in_stock',$4)",
      [product, branch, main.id, code],
    );
    await db.query(
      "insert into inventory_movements(business_group_id,product_id,to_entity_id,to_location_id,movement_type,quantity,reason) values($1,$2,$3,$4,'inward',2,'Local fixture opening stock')",
      [actor.businessId, product, branch, main.id],
    );
    await db.query("commit");
    const stock = async () =>
      (
        await db.query(
          "select (select sum(quantity) from inventory_units where product_id=$1) as quantity, (select count(*) from inventory_movements where product_id=$1) as movements",
          [product],
        )
      ).rows[0];
    const before = await stock(),
      page = await context.newPage(),
      captures = [],
      errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const button = (name) => page.getByRole("button", { name, exact: true });
    const verifyEditor = async () => {
      for (const name of ["Godown name", "Location note"]) {
        const input = page.getByLabel(name, { exact: true });
        await expect(input).toHaveCSS("font-family", /Manrope/);
        await expect(input).toHaveCSS("font-weight", "400");
        await expect(input).toHaveCSS("font-size", "14px");
        await expect(input.locator("..")).toHaveCSS("row-gap", "4px");
        await expect(input.locator("..")).toHaveCSS("line-height", "17px");
      }
    };
    const capture = async (node, visible) => {
      await expect(visible).toBeVisible();
      await expect(
        page.getByText("Loading movements…", { exact: true }),
      ).toHaveCount(0);
      await page.evaluate(async () => {
        if (document.activeElement instanceof HTMLElement && !document.activeElement.closest('[role="listbox"]'))
          document.activeElement.blur();
        await document.fonts.ready;
        await Promise.all(Array.from(document.images).map((image) => image.decode()));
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
    };
    await page.goto(base + "/more/locations");
    await expect(
      page.getByRole("combobox", { name: "Selected godown" }),
    ).toContainText("Main Godown");
    await button("+ New").click();
    await page.getByLabel("Godown name").fill("Overflow Godown");
    await page.getByLabel("Location note").fill("Unit 2 · Back entrance");
    await verifyEditor();
    await capture("2965:39142", button("Save godown"));
    assert.equal(
      (
        await db.query(
          "select id from inventory_locations where company_entity_id=$1 and name='Overflow Godown'",
          [branch],
        )
      ).rowCount,
      0,
    );
    await button("Save godown").click();
    const created = page.getByRole("button", { name: /Overflow Godown/ });
    await expect(created).toContainText("No stock yet");
    await capture(
      "2965:39150",
      page.getByText("New godown saved", { exact: true }),
    );
    await created.click();
    await capture(
      "2965:39158",
      page.getByText("Unit 2 · Back entrance", { exact: true }),
    );
    await button("Back to godowns").click();
    await page.getByRole("button", { name: /Main Godown/ }).click();
    await capture(
      "2965:39167",
      page.getByRole("heading", { name: "Linked movements" }),
    );
    await expect(page.getByText(/Cotton kurta · Purchase/)).toBeVisible();
    await page.getByRole("button", { name: /Edit details/ }).click();
    await expect(page.getByLabel("Location note")).toBeEditable();
    await page.getByLabel("Location note").fill("Use the side entrance");
    await verifyEditor();
    await capture("2965:39178", button("Save changes"));
    await button("Save changes").click();
    await capture(
      "2965:39187",
      page.getByText("Changes saved", { exact: true }),
    );
    await expect(
      page.getByText("Use the side entrance", { exact: true }),
    ).toBeVisible();
    await button("Back to godowns").click();
    await capture(
      "2965:39198",
      page.getByRole("button", { name: /Main Godown.*Use the side entrance/ }),
    );
    await page.reload();
    await page
      .getByRole("button", { name: /Main Godown.*Use the side entrance/ })
      .click();
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Main Godown" }),
    ).toBeVisible();
    await expect(page.getByText(/Cotton kurta · Purchase/)).toBeVisible();
    const persisted = (
      await (
        await context.request.get(
          base + "/api/workspace/locations?entity=" + branch,
        )
      ).json()
    ).locations;
    assert.equal(
      persisted.find((row) => row.id === main.id).location_note,
      "Use the side entrance",
    );
    assert.equal(
      persisted.filter((row) => row.name === "Overflow Godown").length,
      1,
    );
    // Both registers use the same scoped filter and scanner. Exercise their
    // real search endpoints without changing any inventory.
    const selected = (name) => page.getByRole("option", { name, exact: true, selected: true });
    const choose = async (name) => {
      const loaded = page.waitForResponse(response => {
        const url = new URL(response.url());
        return url.pathname === "/api/workspace/stock" && response.request().method() === "GET";
      });
      await page.getByRole("option", { name, exact: true }).click();
      assert((await loaded).ok());
      await expect(page.getByText(/Loading (stock movements|location stock)…/)).toHaveCount(0);
    };
    await page.goto(base + "/more/locations?location=" + main.id);
    const picker = page.getByRole("combobox", { name: "Selected godown" });
    const productTitle = page.getByText("Cotton kurta", { exact: true }).first();
    await capture("2965:38419", productTitle);
    await picker.click();
    await capture("2965:38447", selected("Main Godown"));
    await choose("Overflow Godown");
    const empty = page.getByText("No stock records at this godown", { exact: true });
    await capture("2965:38437",empty);
    await picker.click();
    await capture("2965:38468",selected("Overflow Godown"));
    await choose("Main Godown");
    await expect(productTitle).toBeVisible();
    await button("Scan item or reference").click();
    const manual = page.getByPlaceholder("Type product, barcode, or supplier item code");
    await manual.fill(code);
    await manual.press("Enter");
    await expect(page.getByRole("textbox", { name: "Search items or code" })).toHaveValue(code);
    await expect(productTitle).toBeVisible();

    await page.goto(base + "/more/stock-movements");
    const filter = page.getByRole("combobox", { name: "Filter location" });
    const movement = page.getByText(/Cotton kurta/).first();
    await capture("2965:38481", movement);
    await filter.click();
    await capture("2965:38514", selected("All locations"));
    await choose("Main Godown");
    await capture("2965:38493", movement);
    await filter.click();
    await capture("2965:38530", selected("Main Godown"));
    await choose("Overflow Godown");
    await capture("2965:38505", page.getByText("No matching stock movements.", { exact: true }));
    await filter.click();
    await capture("2965:38546", selected("Overflow Godown"));
    await page.keyboard.press("Escape");
    await expect(filter).toBeFocused();
    await button("Scan item or reference").click();
    await manual.fill("Cotton kurta");
    await manual.press("Enter");
    await expect(page.getByRole("textbox", { name: "Search item or reference" })).toHaveValue("Cotton kurta");
    await expect(page.getByText("No matching stock movements.")).toBeVisible();
    assert.deepEqual(await stock(), before);
    assert.deepEqual(errors, []);
    await fs.writeFile(
      path.join(output, "captures.json"),
      JSON.stringify(captures, null, 2),
    );
    console.log(
      "PASS real owner created one godown, viewed its saved note, opened the original godown and its seeded movement, and edited the note on the same location. Both locations persisted. Verified both stock registers, location choices, empty results and barcode-input search. Stock quantities and movement counts were unchanged.",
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
