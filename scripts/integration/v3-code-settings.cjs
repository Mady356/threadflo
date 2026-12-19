const { randomUUID } = require("node:crypto");
const fs = require("node:fs/promises");
const assert = require("node:assert/strict");
const { Client } = require("pg");
const { expect } = require("@playwright/test");

/** Retained aliases model an imported ambiguous old code; new rules never rewrite either SKU. */
async function verifyCodeSettings({
  config,
  branch,
  base,
  page,
  context,
  body,
  button,
  combo,
  option,
  capture,
}) {
  const url = base + "/api/item-naming";
  const current = await body(await context.request.get(url));
  const rule = {
    ...current.rule,
    groups: {
      finished: { fields: ["design", "colour", "size"], separator: "-" },
      material: { fields: ["design"], separator: "" },
    },
  };
  const initial = await body(
    await context.request.post(url, {
      data: { rule, revision: current.revision, operationId: randomUUID() },
    }),
  );
  assert.equal(initial.revision, 1);
  const known = [];
  async function create(title, code, fields = {}) {
    return body(
      await context.request.post(base + "/api/item-master", {
        data: {
          entity: branch,
          operationId: randomUUID(),
          action: "create",
          title,
          code,
          category: "finished_garment",
          unit: "pcs",
          ...fields,
        },
      }),
    );
  }
  const cotton = await create("Cotton kurta", "CK18");
  for (const size of ["M", "L"]) {
    const row = await create(
      "Cotton kurta · Navy / " + size,
      "CK18-NV-" + size,
      { parent: cotton.id, colour: "Navy", size },
    );
    known.push(row.id);
  }
  const cfg = JSON.parse(await fs.readFile(config));
  assert.equal(cfg.API_URL, "http://127.0.0.1:55721");
  assert.equal(new URL(cfg.DB_URL).host, "127.0.0.1:55722");
  const actor = (await body(await context.request.get(base + "/api/auth/me")))
    .user;
  const db = new Client({ connectionString: cfg.DB_URL });
  try {
    await db.connect();
    await db.query(
      "insert into item_colour_code_aliases(business_id,product_id,code) select $1,id,'CK18' from products where id=any($2) and business_group_id=$1 and current_entity_id=$3",
      [actor.businessId, known, branch],
    );
    const snapshot = async () =>
      (
        await db.query(
          "select id,sku,metadata,internal_code,barcode from products where id=any($1) order by id",
          [known],
        )
      ).rows;
    const original = await snapshot();
    await page.goto(base + "/more/naming-logic", {
      waitUntil: "domcontentloaded",
    });
    const group = (name) =>
      page.getByRole("button", { name: new RegExp("^" + name) });
    const finished = group("Finished goods"),
      material = group("Purchased materials"),
      find = group("Find by code");
    const closed = async (node) => {
      await expect(finished).toHaveAttribute("aria-expanded", "false");
      await capture(node, find);
    };
    await expect(finished).toContainText("CK18-NV-M · v1");
    await expect(material).toContainText("CL-01 · v1");
    await closed("38886");
    await finished.click();
    await capture("38896", button("Edit rule"));
    await material.click();
    await capture("38912", button("Edit rule"));
    await button("Edit rule").click();
    await capture("39035", combo("Part 1"));
    await combo("Part 1").selectOption("advanced");
    const options = page.getByRole("dialog", { name: "Advanced configuration" });
    await options.getByRole("button", { name: "Add naming part" }).click();
    await options.getByLabel("Custom separator").fill("~");
    await options.getByRole("button", { name: "Done" }).click();
    await expect(combo("Part 2")).toBeVisible();
    await expect(combo("Separator")).toContainText("~");
    await button("Cancel").click();
    await find.click();
    const search = page.getByRole("textbox", {
      name: "Enter exact item code or alias",
    });
    await capture("39007", search);
    await search.fill("CK18");
    // A real current design code and two retained variant aliases are ambiguous.
    // Each candidate must remain selectable; no candidate may be silently chosen.
    const candidates = page.locator(".more-code-settings .tf-directory-row");
    await expect(candidates).toHaveCount(3);
    await expect(candidates.filter({ hasText: "Retained alias" })).toHaveCount(
      2,
    );
    await capture("39020", candidates.first());
    await button("Clear code search").click();
    await expect(search).toHaveValue("");
    await expect(candidates).toHaveCount(0);
    await finished.click();
    await button("Edit rule").click();
    await capture("38928", button("Review new version"));
    await expect(button("Review new version")).toBeDisabled();
    await combo("Separator").click();
    await capture("38948", option("Slash ( / )"));
    await option("Slash ( / )").click();
    await capture("39053", button("Review new version"));
    await combo("Separator").click();
    await capture("39103", option("Slash ( / )"));
    await page.keyboard.press("Escape");
    await button("Review new version").click();
    await capture("38971", button("Save new version"));
    await page.route(
      "**/api/item-naming",
      async (route) => {
        assert((await route.fetch()).ok());
        await route.abort("failed");
      },
      { times: 1 },
    );
    await button("Save new version").click();
    await button("Check / retry original rule").click();
    await expect(
      page.getByText("New version saved.", { exact: false }),
    ).toBeVisible();
    const updated = await body(await context.request.get(url));
    assert.equal(updated.revision, 2);
    assert.equal(updated.rule.groups.finished.separator, "/");
    assert.deepEqual(updated.rule.groups.material, rule.groups.material);
    await page.reload();
    await finished.click();
    await expect(finished).toContainText("CK19/NV/L · v2");
    await expect(material).toContainText("CL-01 · v1");
    await capture("38990", button("Edit rule"));
    await finished.click();
    await closed("39073");
    await finished.click();
    await button("Edit rule").click();
    await expect(combo("Separator")).toContainText("Slash");
    await expect(page.getByText("CK20/NV/M", { exact: true })).toBeVisible();
    await capture("39083", combo("Part 1"));
    assert.deepEqual(await snapshot(), original);
    const lookup = await body(
      await context.request.get(
        base +
          "/api/item-code-lookup?" +
          new URLSearchParams({ entity: branch, code: "CK18" }),
      ),
    );
    assert.equal(lookup.rows.filter((x) => x.alias).length, 2);
    console.log(
      "PASS 14 authenticated code policy states, versioned slash rule, safe ambiguous alias lookup and original operation retry. Existing product and barcode records are unchanged.",
    );
  } finally {
    await db.end();
  }
}
module.exports = { verifyCodeSettings };
