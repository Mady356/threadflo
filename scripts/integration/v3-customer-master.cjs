/** Authenticated More customer directory, edit, duplicate, and billing states. */
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { Client } = require("pg");
const { randomUUID } = require("node:crypto");
const { expect: assertions } = require("@playwright/test");
const { base, openLocalOwner } = require("./v3-local-owner.cjs");
const expect = assertions.configure({ timeout: 30000 });

async function main() {
  const [config, output] = process.argv.slice(2);
  assert(
    config && output,
    "Supply the local Supabase status and evidence directory",
  );
  const { context, browser, branch } = await openLocalOwner(
    config,
    "Customers",
  );
  const local = JSON.parse(await fs.readFile(config));
  assert.equal(new URL(local.DB_URL).host, "127.0.0.1:55722");
  const db = new Client({ connectionString: local.DB_URL });
  try {
    await db.connect();
    await fs.mkdir(output, { recursive: true });
    async function seed(name, phone, type = "Retail", state = "") {
      const id = randomUUID();
      const response = await context.request.post(
        base + "/api/workspace/customers",
        {
          data: {
            entity: branch,
            id,
            doc: { name, phone, type, state },
            operation: randomUUID(),
            revision: 0,
          },
        },
      );
      const body = await response.json();
      assert(response.ok(), body.error);
      assert.equal(body.customer.id, id);
      return body.customer;
    }
    const meera = await seed("Meera Shah", "9000006641");
    const anika = await seed("Anika Rao", "9000000214");
    const royal = await seed("Royal Designs", "", "Wholesale", "27");
    // Existing customers can have imported business codes. Seed these only inside this new workspace.
    for (const [contact, code] of [
      [meera, "CUS-204"],
      [anika, "CUS-205"],
      [royal, "CUS-116"],
    ]) {
      const changed = await db.query(
        "update customers set metadata=jsonb_set(coalesce(metadata,'{}'::jsonb),'{businessCode}',to_jsonb($1::text)) where id=$2 and business_group_id=(select business_group_id from company_entities where id=$3)",
        [code, contact.id, branch],
      );
      assert.equal(changed.rowCount, 1);
    }
    const page = await context.newPage(),
      captures = [],
      errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const button = (name) => page.getByRole("button", { name, exact: true });
    const link = (name) => page.getByRole("link", { name });
    const text = (name) => page.getByText(name, { exact: true });
    const search = page.getByLabel("Search customers", { exact: true });
    async function capture(node, visible) {
      await page.waitForLoadState("networkidle");
      await expect(page.getByText(/^Loading customers?…$/)).toHaveCount(0);
      await expect(visible).toBeVisible();
      await page.evaluate(async () => {
        if (document.activeElement instanceof HTMLElement)
          document.activeElement.blur();
        await document.fonts.ready;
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
    await page.goto(base + "/more/customers");
    await capture("2965:34548", link(/Royal Designs/));
    await link(/Meera Shah/).click();
    await expect(text("•••• 6641")).toBeVisible();
    await button("Edit").click();
    const edit = page.getByRole("dialog", {
      name: "Edit customer",
      exact: true,
    });
    await edit
      .getByLabel("Contact note (optional)", { exact: true })
      .fill("Prefers a call about orders");
    await capture(
      "2965:35497",
      edit.getByRole("button", { name: "Save changes" }),
    );
    await edit
      .getByRole("button", { name: "Save changes", exact: true })
      .click();
    await expect(text("Prefers a call about orders")).toBeVisible();
    await page.reload();
    await expect(text("Prefers a call about orders")).toBeVisible();
    await link("Back to Customers").click();
    await capture("2965:35759", link(/Meera Shah/));
    await search.fill("Meera");
    await expect(link(/Anika Rao/)).toHaveCount(0);
    await capture("2965:35852", link(/Meera Shah/));
    await link(/Meera Shah/).click();
    await expect(text("Prefers a call about orders")).toBeVisible();
    await link("Back to Customers").click();
    await expect(search).toHaveValue("Meera");
    await button("Clear search").click();
    await link(/Royal Designs/).click();
    await capture("2965:35485", text("Maharashtra"));
    await link("Back to Customers").click();
    await button("+ New").click();
    const form = page.getByRole("dialog", {
      name: "New customer",
      exact: true,
    });
    const field = (name) => form.getByLabel(name, { exact: true });
    await field("Name").fill("Nisha Verma");
    await field("Phone (optional)").fill("9000008850");
    await capture(
      "2965:34599",
      form.getByRole("button", { name: "Save customer" }),
    );
    await field("Phone (optional)").fill("9000000214");
    await capture(
      "2965:34617",
      form.getByText("Matching customer found", { exact: true }),
    );
    await form.getByRole("link", { name: /View Anika Rao/ }).click();
    await capture("2965:35476", text("•••• 0214"));
    await page.getByText("More customer details",{exact:true}).click();
    await expect(link(/Transactions/)).toBeVisible();
    await expect(link(/Customer account/)).toBeVisible();
    assert(new URL(page.url()).pathname.endsWith(anika.id));
    await link("Back to Customers").click();
    await button("+ New").click();
    await field("Name").fill("Nisha Verma");
    await field("Phone (optional)").fill("9000008850");
    await form.getByText("Tax details (optional)", { exact: true }).click();
    await field("State (optional)").selectOption("27");
    await capture("2965:34639", field("GSTIN (optional)"));
    await form
      .getByRole("button", { name: "Save customer", exact: true })
      .click();
    await capture("2965:34629", text("Customer added"));
    const nisha = new URL(page.url()).pathname.split("/").pop();
    await button("Edit").click();
    await capture(
      "2965:34659",
      edit.getByLabel("Contact note (optional)", { exact: true }),
    );
    await edit
      .getByLabel("Contact note (optional)", { exact: true })
      .fill("Call after 5 pm");
    await edit
      .getByRole("button", { name: "Save changes", exact: true })
      .click();
    await capture("2965:34672", text("Call after 5 pm"));
    for (const [id, note] of [
      [nisha, "Call after 5 pm"],
      [meera.id, "Prefers a call about orders"],
    ]) {
      const response = await context.request.get(
        base +
          "/api/sales/customer-profile?" +
          new URLSearchParams({ entity: branch, customer: id }),
      );
      assert(response.ok());
      assert.equal((await response.json()).customer.contactNote, note);
    }
    assert.deepEqual(errors, []);
    await fs.writeFile(
      path.join(output, "captures.json"),
      JSON.stringify(captures, null, 2),
    );
    console.log(
      "PASS authenticated customer directory, retained search, original matching customer, contact notes, wholesale billing and creation.",
    );
  } finally {
    await db.end();
    await browser.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
