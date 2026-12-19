/** More employee records are scoped to a branch and do not grant an app login. */
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { Client } = require("pg");
const { expect: assertions } = require("@playwright/test");
const { base, openLocalOwner } = require("./v3-local-owner.cjs");
const expect = assertions.configure({ timeout: 30000 });

async function main() {
  const [configFile, output] = process.argv.slice(2);
  assert(configFile && output);
  const config = JSON.parse(await fs.readFile(configFile));
  assert.equal(new URL(config.DB_URL).host, "127.0.0.1:55722");
  const { branch, browser, context } = await openLocalOwner(
    configFile,
    "Employees",
  );
  const db = new Client({ connectionString: config.DB_URL });
  try {
    await fs.mkdir(output, { recursive: true });
    await db.connect();
    const actor = (
      await (await context.request.get(base + "/api/auth/me")).json()
    ).user;
    const renamed = await db.query(
      "update company_entities set name='Main Store' where id=$1 and business_group_id=$2",
      [branch, actor.businessId],
    );
    assert.equal(renamed.rowCount, 1);
    const originalAnanya = randomUUID();
    for (const [id, name, code, role] of [
      [originalAnanya, "Ananya Rao", "EMP-018", "Store manager"],
      [randomUUID(), "Sunita Patel", "EMP-021", "Sales associate"],
      [randomUUID(), "Ramesh Kumar", "EMP-030", "Production coordinator"],
    ]) {
      await db.query(
        "insert into employee_records(id,business_group_id,company_entity_id,code,name,role_label,created_by) values($1,$2,$3,$4,$5,$6,$7)",
        [id, actor.businessId, branch, code, name, role, actor.id],
      );
    }
    const page = await context.newPage(),
      captures = [],
      errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const button = (name) => page.getByRole("button", { name, exact: true });
    const record = (name) =>
      page
        .locator(".tf-directory-list")
        .getByRole("button", { name: new RegExp(name) });
    const heading = (name) => page.getByRole("heading", { name, exact: true });
    async function capture(node, locator) {
      await page.waitForLoadState("networkidle");
      await expect(locator).toBeVisible();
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
    await page.goto(base + "/more/staff");
    await capture("2965:34681", record("Ananya Rao"));
    for (const [name, node] of [
      ["Sunita Patel", "2965:35519"],
      ["Ramesh Kumar", "2965:35530"],
    ]) {
      await record(name).click();
      await page.getByRole("button",{name:/^Work profile/}).click();
      await expect(page.getByText("Role",{exact:true})).toBeVisible();
      const role = button("Role and assigned location");
      await expect(role).toHaveAttribute("aria-expanded","false");
      if(node === "2965:35519") {
        await role.click();
        await expect(page.getByText("Location",{exact:true})).toBeVisible();
      }
      await capture(node, heading(name));
      await button("Back to employee record").click();
      await expect(button("Edit employee")).toBeVisible();
      await button("Back to employees").click();
    }
    const search = page.getByRole("textbox", {
      name: "Search name, role or code",
      exact: true,
    });
    await search.fill("Ananya");
    await expect(page.locator(".tf-directory-row")).toHaveCount(1);
    await capture("2965:35540", record("Ananya Rao"));
    await record("Ananya Rao").click();
    await capture("2965:34693", heading("Ananya Rao"));
    await page.getByRole("button", { name: /Work history/ }).click();
    await capture(
      "2965:34706",
      page.getByText(
        "No work history is explicitly linked to this employee record.",
      ),
    );
    await button("Back").click();
    await button("Edit employee").click();
    const edit = page.getByRole("dialog", {
      name: "Edit employee",
      exact: true,
    });
    await edit
      .getByLabel("Phone (optional)", { exact: true })
      .fill("9000006602");
    await capture(
      "2965:34731",
      edit.getByRole("button", { name: "Save changes" }),
    );
    await edit.getByRole("button", { name: "Save changes" }).click();
    await capture("2965:34757", page.getByText("•••• 6602", { exact: true }));
    await button("Back to employees").click();
    await expect(search).toHaveValue("Ananya");
    await button("Clear search").click();
    await button("+ New").click();
    const create = page.getByRole("dialog", {
      name: "New employee",
      exact: true,
    });
    await create.getByLabel("Name", { exact: true }).fill("Arjun Shah");
    await create
      .getByLabel("Work role", { exact: true })
      .fill("Sales associate");
    await expect(create.getByLabel("Location", { exact: true })).toHaveValue(
      "Main Store",
    );
    await capture(
      "2965:34718",
      create.getByRole("button", { name: "Save employee" }),
    );
    await create.getByRole("button", { name: "Save employee" }).click();
    await capture("2965:34745", heading("Arjun Shah"));
    await expect(page.getByRole("button", { name: /Work history/ })).toHaveCount(0);
    await button("Edit employee").click();
    await capture("2965:34770", edit.getByLabel("Name", { exact: true }));
    await button("Back from employee form").click();
    await button("Back to employees").click();
    await page.reload();
    await capture("2965:34784", record("Arjun Shah"));
    await record("Arjun Shah").click();
    await expect(page.getByRole("button", { name: /Work history/ })).toBeVisible();
    assert.equal(
      (
        await db.query(
          "select phone from employee_records where id=$1 and company_entity_id=$2",
          [originalAnanya, branch],
        )
      ).rows[0].phone,
      "9000006602",
    );
    assert.equal(
      (
        await db.query(
          "select count(*) from employee_records where company_entity_id=$1",
          [branch],
        )
      ).rows[0].count,
      "4",
    );
    assert.equal(
      (
        await db.query(
          "select count(*) from user_profiles where business_id=$1",
          [actor.businessId],
        )
      ).rows[0].count,
      "1",
    );
    assert.deepEqual(errors, []);
    await fs.writeFile(
      path.join(output, "captures.json"),
      JSON.stringify(captures, null, 2),
    );
    console.log(
      "PASS authenticated employee directory, original identities, saved phone, branch location, independent app access and persisted new employee.",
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
