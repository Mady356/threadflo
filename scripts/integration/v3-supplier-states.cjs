/** Supplier creation, validation and editing with a fresh local owner and real contact API. */
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { Client } = require("pg");
const { randomUUID } = require("node:crypto");
const { expect: assertions } = require("@playwright/test");
const { base, openLocalOwner } = require("./v3-local-owner.cjs");
const expect = assertions.configure({ timeout: 30000 });

async function main() {
  const [configFile, output] = process.argv.slice(2);
  assert(
    configFile && output,
    "Supply the isolated Supabase status and screenshot directory",
  );
  const { branch, browser, context } = await openLocalOwner(
    configFile,
    "Suppliers",
  );
  await fs.mkdir(output, { recursive: true });
  const config = JSON.parse(await fs.readFile(configFile));
  assert.equal(new URL(config.DB_URL).host, "127.0.0.1:55722");
  const db = new Client({ connectionString: config.DB_URL });
  try {
    await db.connect();
    const me = await context.request.get(base + "/api/auth/me");
    const group = (await me.json()).user.businessId;
    async function assignFixtureCode(id, code) {
      const result = await db.query("update external_parties set supplier_code=$1 where id=$2 and business_group_id=$3", [code, id, group]);
      assert.equal(result.rowCount, 1);
    }
    const page = await context.newPage();
    const errors = [],
      captures = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const button = (scope, name) =>
      scope.getByRole("button", { name, exact: true });
    const dialog = (name) => page.getByRole("dialog", { name, exact: true });
    const heading = (name) => page.getByRole("heading", { name, exact: true });
    async function capture(node, visible) {
      await expect(visible).toBeVisible();
      await page.evaluate(async () => {
        if (document.activeElement instanceof HTMLElement)
          document.activeElement.blur();
        await document.fonts.ready;
      });
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      const file = node.replace(":", "-") + ".png";
      await page.screenshot({
        path: path.join(output, file),
        animations: "disabled",
      });
      captures.push({ node, file, route: new URL(page.url()).pathname });
      await fs.writeFile(path.join(output, "captures.json"), JSON.stringify(captures, null, 2));
    }
    async function seed(name, state, gstStatus, gstin = "") {
      const id = randomUUID();
      const response = await context.request.post(
        base + "/api/workspace/contacts",
        {
          headers: { origin: base },
          data: {
            id,
            operationId: randomUUID(),
            entity: branch,
            name,
            phone: "",
            type: "supplier",
            state,
            gstin,
            gstStatus,
            note: "",
            location: "",
            customerType: "Retail",
            workerType: "Individual",
            workTypes: [],
          },
        },
      );
      assert(response.ok(), "Seed local supplier: " + response.status());
      if (name === "Example Textiles") await assignFixtureCode(id, "SUP-034");
    }
    const directory = () => page.goto(base + "/more/suppliers");
    async function detail(name) {
      await directory();
      await page.getByRole("link", { name: new RegExp(name) }).click();
      await expect(heading(name)).toBeVisible();
      await expect(
        page.getByText("No purchases recorded", { exact: true }),
      ).toBeVisible();
    }
    async function edit() {
      await button(page, "Edit").click();
      const form = dialog("Edit supplier");
      await expect(button(form, "Save changes")).toBeEnabled();
      return form;
    }
    async function newSupplier() {
      await directory();
      await button(page, "+ New").click();
      return dialog("New supplier");
    }
    async function setGst(form, value) {
      await button(form, "GST status").click();
      await dialog("GST registration")
        .getByRole("button", { name: new RegExp("^" + value + " ") })
        .click();
    }
    await seed("Example Textiles", "19", "Registered", "19ABCDE1234F1Z5");
    await seed("Demo Weaves", "19", "Unregistered");
    await seed("Sona", "08", "Not set");
    await directory();
    await capture("2965:34986", page.getByText("Sona", { exact: true }));
    const search = page.getByRole("textbox");
    await search.fill("Demo");
    await expect(
      page.getByRole("link", { name: /Example Textiles/ }),
    ).toHaveCount(0);
    await capture(
      "2965:35580",
      page.getByRole("link", { name: /Demo Weaves/ }),
    );
    const clear = button(page, "Clear search");
    const [fieldBox, clearBox] = await Promise.all([
      page.locator(".more-contact-search .tf-search").boundingBox(),
      clear.boundingBox(),
    ]);
    assert(
      clearBox.x + clearBox.width <= fieldBox.x + fieldBox.width + 1 &&
        clearBox.x > fieldBox.x + fieldBox.width / 2,
    );
    await clear.click();
    await expect(search).toHaveValue("");
    await detail("Example Textiles");
    await page.getByRole("button",{name:/Tax details/}).click();
    const registration=page.locator('[data-figma-node="2965:35031"]');
    await capture("2965:35031",registration.getByText("On file",{exact:true}));
    await registration.getByText("On file",{exact:true}).click();
    await expect(registration.getByText("19ABCDE1234F1Z5",{exact:true})).toBeVisible();
    await detail("Demo Weaves");
    await capture(
      "2965:35041",
      page.getByText("Unregistered", { exact: true }),
    );
    await detail("Sona");
    await capture(
      "2965:35051",
      page
        .locator(".more-fact")
        .filter({ has: page.getByText("GST registration", { exact: true }) })
        .getByText("Not set", { exact: true }),
    );
    let form = await newSupplier();
    const name = form.getByLabel("Business name *", { exact: true });
    await form
      .getByRole("textbox", { name: "Phone (optional)", exact: true })
      .fill("90000 00498");
    await form.getByLabel("State", { exact: true }).selectOption("08");
    await name.focus();
    await form.getByLabel("State", { exact: true }).focus();
    await expect(button(form, "Save supplier")).toBeDisabled();
    const invalidStatus = button(form, "GST status");
    await expect(invalidStatus).toHaveClass(/tf-review-value/);
    await expect(invalidStatus).toContainText("Not set");
    await expect(form.getByText("Enter a business name", { exact: true })).toHaveCSS("color", "rgb(128, 80, 15)");
    await expect(button(form, "Save supplier")).toHaveCSS("opacity", "0.42");
    await invalidStatus.click();
    await button(dialog("GST registration"), "Close").click();
    await capture(
      "2965:35188",
      page.getByText("Enter a business name", { exact: true }),
    );
    await name.fill("Riya Fabrics");
    await button(form, "Clear business name").click();
    await expect(button(form, "Save supplier")).toBeDisabled();
    await name.fill("Riya Fabrics");
    const createStatus = button(form, "GST status");
    await expect(createStatus.locator("strong")).toHaveCSS("font-size", "14px");
    await expect(createStatus.locator("small")).toHaveCSS("font-size", "12px");
    await expect(createStatus.locator("img")).toHaveAttribute("src", "/approved/icons/filter-chevron.svg");
    await capture("2965:35061", button(form, "Save supplier"));
    await button(form, "GST status").click();
    await expect(dialog("GST registration").getByRole("heading")).toHaveCSS("font-size", "17px");
    await expect(dialog("GST registration").locator(".more-caption")).toHaveCSS("line-height", "16px");
    await capture("2965:35073", dialog("GST registration"));
    const initialChoice = dialog("GST registration");
    await expect(initialChoice.getByRole("button", {name: /^Not set /})).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Escape");
    await expect(initialChoice).toHaveCount(0);
    await expect(button(form, "GST status")).toBeFocused();
    await button(form, "GST status").click();
    await button(initialChoice, "Close").click();
    await setGst(form, "Registered");
    await button(form, "Save supplier").click();
    await expect(form.getByRole("alert")).toContainText("GSTIN");
    await form.getByLabel("GSTIN *", { exact: true }).fill("08ABCDE1234F1Z5");
    await capture("2965:35098", form.getByLabel("GSTIN *", { exact: true }));
    await setGst(form, "Unregistered");
    await capture("2965:35226", button(form, "GST status"));
    await setGst(form, "Not set");
    await button(form, "Save supplier").click();
    await capture(
      "2965:35111",
      page.getByText("No purchases recorded", { exact: true }),
    );
    const riyaPath = new URL(page.url()).pathname;
    await directory();
    await capture(
      "2965:35123",
      page.getByRole("link", { name: /Riya Fabrics/ }),
    );
    await detail("Riya Fabrics");
    form = await edit();
    await expect(button(form, "GST status").locator("span")).toHaveCSS("font-size", "14px");
    await capture("2965:35213", button(form, "Save changes"));
    await setGst(form, "Registered");
    await form.getByLabel("GSTIN *", { exact: true }).fill("08ABCDE1234F1Z5");
    await capture("2965:35250", form.getByLabel("GSTIN *", { exact: true }));
    await button(form, "Save changes").click();
    await capture(
      "2965:35200",
      page.getByText("On file · Not verified", { exact: true }),
    );
    form = await edit();
    await setGst(form, "Unregistered");
    await capture("2965:35264", button(form, "Save changes"));
    await button(form, "Save changes").click();
    await expect(form).toHaveCount(0);
    await capture(
      "2965:35238",
      page.getByText("Unregistered", { exact: true }),
    );
    await page.reload();
    await expect(page.getByText("Unregistered", { exact: true })).toBeVisible();
    assert.equal(new URL(page.url()).pathname, riyaPath);
    form = await newSupplier();
    await form
      .getByLabel("Business name *", { exact: true })
      .fill("Riya Fabrics");
    await form
      .getByLabel("Phone (optional)", { exact: true })
      .fill("90000 00498");
    await form.getByLabel("State", { exact: true }).selectOption("08");
    await setGst(form, "Unregistered");
    await expect(button(form,"GST status")).toContainText("Unregistered");
    await expect(form.locator(".more-known-supplier")).toBeVisible();
    await capture("2965:35164", button(form, "Save supplier"));
    await button(form, "Save supplier").click();
    const open = form.getByRole("link", { name: "Open supplier", exact: true });
    await expect(form.getByText("This name and phone match an existing supplier.", {exact:true})).toBeVisible();
    await capture("2965:35176", open);
    await open.click();
    await expect(heading("Riya Fabrics")).toBeVisible();
    assert.equal(new URL(page.url()).pathname, riyaPath);
    assert.deepEqual(errors, []);
    for(const [name,workerType,work,phone,node] of [
      ["Neha","Individual","Finishing","9899990142","2965:35558"],
      ["Kiran Workshop","Workshop","Stitching","9899990155","2965:35569"],
    ]) {
      const id = randomUUID();
      const code = workerType === "Workshop" ? "KAR-055" : "KAR-042";
      const worker = await context.request.post(base+"/api/workspace/contacts",{headers:{origin:base},data:{
        id,operationId:randomUUID(),entity:branch,name,phone,type:"karigar",state:"",gstin:"",gstStatus:"Not set",note:"",location:"",customerType:"Retail",workerType,workTypes:[work],
      }});
      assert(worker.ok(), "Create actual fictional worker: "+worker.status());
      await assignFixtureCode(id, code);
      await page.goto(base+"/more/karigars");
      await page.getByRole("textbox").fill(name);
      const row=page.getByRole("link",{name:new RegExp(name+".*"+work)});
      await expect(row).toContainText(code);
      if(name==="Neha") await capture("2965:35549",row);
      await row.click();
      const record=page.locator(`[data-figma-node="${node}"]`);
      await expect(record.getByRole("link",{name:"Call "+name})).toHaveAttribute("href","tel:"+phone);
      await expect(record.getByText(work,{exact:true})).toBeVisible();
      await capture(node,record.getByText("No work assigned",{exact:true}));
    }
    async function sairaForm() {
      await page.goto(base + "/more/karigars");
      await button(page, "+ New").click();
      const form = dialog("New job worker");
      await form.getByLabel("Worker name *", { exact: true }).fill("Saira Embroidery");
      await form.getByLabel("Phone (optional)", { exact: true }).fill("90000 08801");
      await form.getByLabel("Type", { exact: true }).selectOption("Workshop");
      await button(form, "Work types").click();
      const sheet = dialog("Work types");
      await sheet.getByLabel("Embroidery", { exact: true }).check();
      return { form, sheet };
    }
    await page.goto(base+"/more/karigars");
    const workshop = page.getByRole("link",{name:/Kiran.*Stitching/});
    await expect(page.getByRole("link",{name:/Neha.*Finishing/})).toBeVisible();
    await expect(workshop).toContainText("KAR-");
    await capture("2965:34797",workshop);
    let entry = await sairaForm();
    await button(entry.sheet, "Apply").click();
    await capture("2965:34831", button(entry.form, "Save worker"));
    await button(entry.form, "Work types").click();
    const selectedType = entry.sheet.getByLabel("Embroidery", { exact: true });
    await expect(selectedType).toBeChecked();
    await capture("2965:34843", selectedType);
    await button(entry.sheet, "Apply").click();
    await button(entry.form, "Save worker").click();
    const created = page.locator('[data-figma-node="2965:34882"]');
    const phone = created.getByRole("link", { name: "Call Saira Embroidery" });
    await expect(phone).toHaveText("•••• 8801");
    await expect(phone).toHaveAttribute("href", "tel:9000008801");
    await expect(created.locator(".more-fact").filter({
      has: page.getByText("Work types", { exact: true }),
    })).toContainText("Embroidery");
    await expect(heading("Job worker details")).toBeVisible();
    await capture("2965:34882", phone);
    const workerPath = new URL(page.url()).pathname;
    await button(page, "Edit").click();
    await expect(button(dialog("Edit job worker"), "Save changes")).toBeEnabled();
    await capture("2965:34973", dialog("Edit job worker").getByLabel("Contact note (optional)", { exact: true }));
    await button(page, "Back from contact editor").click();
    await page.goto(base + "/more/karigars");
    const savedRow = page.getByRole("link", { name: /Saira Embroidery/ });
    await expect(savedRow).toContainText("Embroidery");
    await capture("2965:34920", savedRow);
    await savedRow.click();
    await expect(heading("Job worker details")).toBeVisible();
    await expect(page.getByText("No work assigned", { exact: true })).toBeVisible();
    assert.equal(new URL(page.url()).pathname, workerPath);
    entry = await sairaForm();
    await button(entry.sheet, "Apply").click();
    await capture("2965:34961", button(entry.form, "Save worker"));
    await button(entry.form, "Save worker").click();
    const openWorker = entry.form.getByRole("link", { name: "Open worker", exact: true });
    await capture("2965:34870", openWorker);
    await openWorker.click();
    await expect(heading("Saira Embroidery")).toBeVisible();
    assert.equal(new URL(page.url()).pathname, workerPath);
    const count = await db.query(
      "select count(*)::int as total from external_parties where business_group_id=$1 and name=$2",
      [group, "Saira Embroidery"],
    );
    assert.equal(count.rows[0].total, 1);
    assert.deepEqual(errors, []);
    console.log(
      "PASS " +
        captures.length +
        " authenticated supplier and worker states, including required fields, tax transitions, the new workshop confirmation and duplicate resolution.",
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
