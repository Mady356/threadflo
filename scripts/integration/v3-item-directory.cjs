/** Authenticated design directory and variant creation through the local application. */
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID, randomBytes } = require("node:crypto");
const { chromium, expect: assertions } = require("@playwright/test");
const { createClient } = require("@supabase/supabase-js");
const { createServerClient } = require("@supabase/ssr");
const expect = assertions.configure({ timeout: 30000 });
const base = "http://127.0.0.1:3218";
function data(result) {
  if (result.error) throw Error(result.error.message);
  return result.data;
}

async function main() {
  const [configFile, output] = process.argv.slice(2);
  assert(
    configFile && output,
    "Supply the isolated status and screenshot directory",
  );
  const config = JSON.parse(await fs.readFile(configFile));
  assert.equal(config.API_URL, "http://127.0.0.1:55721");
  assert.equal(new URL(config.DB_URL).host, "127.0.0.1:55722");
  await fs.mkdir(output, { recursive: true });
  const admin = createClient(config.API_URL, config.SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const email = "catalogue-" + randomUUID() + "@combined.threadflo.test",
    password = randomBytes(24).toString("base64url");
  const user = data(
    await admin.auth.admin.createUser({ email, password, email_confirm: true }),
  ).user;
  const ws = data(
    await admin.rpc("create_owner_workspace", {
      p_user_id: user.id,
      p_full_name: "Fictional Catalogue Owner",
      p_business_name: "Fictional Catalogue " + user.id,
      p_business_types: ["retail"],
      p_city: "Main Godown",
      p_language: "en",
    }),
  );
  const branch = data(
    await admin
      .from("company_entities")
      .select("id")
      .eq("business_group_id", ws.business_id)
      .order("created_at")
      .limit(1)
      .single(),
  ).id;
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      reducedMotion: "reduce",
    });
    const auth = createServerClient(config.API_URL, config.ANON_KEY, {
      cookies: {
        getAll: async () =>
          (await context.cookies(base)).map(({ name, value }) => ({
            name,
            value,
          })),
        setAll: async (rows) =>
          context.addCookies(
            rows.map(({ name, value }) => ({ name, value, url: base })),
          ),
      },
    });
    assert.equal(
      data(await auth.auth.signInWithPassword({ email, password })).user.id,
      user.id,
    );
    const me = await context.request.get(base + "/api/auth/me");
    assert.equal((await me.json()).user.businessId, ws.business_id);
    async function seed(title, code, extra = {}) {
      const r = await context.request.post(base + "/api/item-master", {
        headers: { origin: base },
        data: {
          action: "create",
          entity: branch,
          operationId: randomUUID(),
          title,
          code,
          category: "finished_garment",
          unit: "pcs",
          ...extra,
        },
      });
      assert(
        r.ok(),
        "Create a source design through Item Master: " + r.status(),
      );
      return r.json();
    }
    // Canonical photo slots exported from 2965:35861; all reads still go through private storage.
    async function design(title, code, photo) {
      const item = await seed(title, code);
      const bytes = await fs.readFile(
        path.join(__dirname, "../fixtures/v3-item-photos", photo + ".png"),
      );
      async function post(route, data) {
        const response = await context.request.post(base + route, {
          headers: { origin: base },
          data,
        });
        assert(response.ok(), route + " returned " + response.status());
        return response.json();
      }
      const asset = await post("/api/capture/assets", {
        entity: branch,
        mode: "product",
        targetType: "product",
        targetId: item.id,
        lineId: "main",
        size: bytes.length,
        mime: "image/png",
        method: "upload",
      });
      data(
        await auth.storage
          .from(asset.bucket)
          .uploadToSignedUrl(asset.path, asset.token, bytes, {
            contentType: "image/png",
            upsert: false,
          }),
      );
      await post("/api/capture/assets/" + asset.id, {});
      await post("/api/capture/assets/" + asset.id + "/finalize", {
        operationId: randomUUID(),
        role: "overview",
        makeMain: true,
      });
      return item;
    }
    await design("Printed dupatta", "DP09", "dupatta");
    await design("Chikankari kurta", "CH24", "chikankari");
    await design("Maroon lehenga", "EX-LH48", "lehenga");
    const cotton = await design("Cotton kurta", "CK18", "cotton");
    await seed("Cotton kurta · Navy / M", "CK18-NV-M", {
      parent: cotton.id,
      colour: "Navy",
      size: "M",
    });
    const page = await context.newPage(),
      errors = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.setDefaultTimeout(30000);
    const go = (pathname) =>
      page.goto(base + pathname, {
        waitUntil: "domcontentloaded",
        timeout: 90000,
      });
    const btn = (name) => page.getByRole("button", { name, exact: true });
    const heading = (name) =>
      page.getByRole("heading", { name, exact: true }).first();
    const search = page.getByPlaceholder("Search design or code");
    const rows = page.locator(".im-directory-row");
    const shots = [];
    async function capture(node, name, landmark) {
      await expect(landmark).toBeVisible();
      if (await page.locator(".im-directory-list").count()) {
        const expectedPhotos = await rows.evaluateAll(
          (el) =>
            el.filter((x) => !x.textContent.includes("Sage green kurta"))
              .length,
        );
        await expect(rows.locator("img")).toHaveCount(expectedPhotos);
      }
      if (await page.locator("input:focus,select:focus").count())
        await page
          .locator("input:focus,select:focus")
          .evaluate((el) => el.blur());
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all(
          Array.from(document.images).map((image) =>
            image.decode().catch(() => {}),
          ),
        );
      });
      assert.deepEqual(errors, []);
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
      shots.push({ node, file, route: page.url().slice(base.length), name });
      await fs.writeFile(
        path.join(output, "captures.json"),
        JSON.stringify(shots, null, 2),
      );
      console.log("Captured " + node + " " + name);
    }
    async function directory(node, title, count) {
      await go("/more/products");
      await expect(rows).toHaveCount(count);
      await capture(node, title, rows.first());
    }
    async function filter(node, query, title) {
      await search.fill(query);
      await expect(rows).toHaveCount(1);
      await expect(rows).toContainText(title);
      await capture(node, "Search " + query, btn("Clear search"));
      await btn("Clear search").click();
      await expect(search).toHaveValue("");
    }
    async function variant(parent, colour, size, code, price, node) {
      await go("/more/products/new?parent=" + parent);
      await expect(page.locator(".wf-master-caption")).toContainText(
        parent === cotton.id ? "Cotton kurta" : "Sage green kurta",
      );
      await page.getByLabel("Colour", { exact: true }).fill(colour);
      await page.getByLabel("Size", { exact: true }).fill(size);
      await page.getByLabel("Business item code", { exact: true }).fill(code);
      await page
        .getByLabel("Selling price", { exact: true })
        .fill(String(price));
      await capture(
        node,
        "Add variant " + colour + " / " + size,
        btn("Save variant"),
      );
      await btn("Save variant").click();
      await expect(heading("Variant created")).toBeVisible();
      await expect(page.locator(".wf-review-row dd").first()).toContainText(
        String(price).replace(/\B(?=(\d{3})+(?!\d))/g, ","),
      );
      const jump = page.getByRole("link", {
        name: new RegExp(colour + " / " + size),
      });
      const id = (await jump.getAttribute("href")).split("/").at(-1);
      const r = await context.request.get(
        base + "/api/item-master?product=" + id,
      );
      assert(r.ok());
      const details = await r.json();
      assert.equal(details.parentId, parent);
      assert.equal(details.price.amount, price);
      const specific = details.variants.find((v) => v.id === id);
      assert.equal(specific.available, 0);
      assert.equal(specific.code, code);
      await expect(page.locator(".wf-variant-stock strong")).toHaveText(
        "0 pcs",
      );
      await expect(page.locator(".wf-variant-activity")).toContainText(
        "No receipt yet",
      );
      if (parent === cotton.id)
        await capture("2965:35622", "Navy XL created at zero stock", jump);
      await page.getByRole("link", { name: "View items", exact: true }).click();
    }
    await directory("2965:34130", "Design directory", 4);
    await filter("2965:35303", "Cotton", "Cotton kurta");
    await variant(cotton.id, "Navy", "XL", "CK18-NV-XL", 1050, "2965:35410");
    await directory("2965:35819", "Designs after Navy XL", 4);
    await filter("2965:35900", "Cotton", "Cotton kurta");
    await page.getByRole("link", { name: "New item", exact: true }).click();
    await page
      .getByLabel("Design name", { exact: true })
      .fill("Sage green kurta");
    await page.getByLabel("Business code", { exact: true }).fill("SG25");
    await page
      .getByLabel("Category", { exact: true })
      .selectOption("finished_garment");
    await capture("2965:35277", "New Sage design", btn("Save item"));
    await btn("Save item").click();
    const add = page.getByRole("link", { name: /Add the first variant/ });
    await capture("2965:35589", "New design persisted", add);
    const sage = new URL(await add.getAttribute("href"), base).searchParams.get(
      "parent",
    );
    await page.getByRole("link", { name: "View items", exact: true }).click();
    await directory("2965:35645", "Directory after creating Sage", 5);
    await filter("2965:35771", "Sage", "Sage green kurta");
    await variant(sage, "Sage", "M", "SG25-SG-M", 1200, "2965:35684");
    await directory("2965:35861", "Directory after Sage M", 5);
    await filter("2965:35915", "Sage", "Sage green kurta");
    await search.fill("SG25-SG-M");
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText("Sage green kurta");
    await rows.first().click();
    await capture(
      "2965:35786",
      "Sage design with saved variant and stock",
      page.getByRole("link", { name: /Sage \/ M.*0 pcs/ }),
    );
    console.log(
      "PASS authenticated design creation, two variant prices and zero stock, family counts, variant-code search and clear across " +
        shots.length +
        " approved states.",
    );
  } finally {
    await browser.close();
  }
}
main().catch((err) => {
  console.error(err.message.split("Call log:")[0]);
  process.exitCode = 1;
});
