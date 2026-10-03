const {
  chromium,
  expect,
} = require("@playwright/test");
const fs = require("fs");
(async () => {
  const base = "http://127.0.0.1:3141",
    id = (n) => "40000000-0000-4000-8000-" + String(n).padStart(12, "0");
  const browser = await chromium.launch(),
    context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      extraHTTPHeaders: { "x-passport-test-token": "passport-local-test-only" },
    });
  await context.addCookies([
    { name: "satvaseekr_dev_auth", value: "1", url: base },
  ]);
  await context.addInitScript(
    ({ u, b }) =>
      localStorage.setItem(
        "satvaseekr-dev-auth-user",
        JSON.stringify({
          id: u,
          businessId: b,
          name: "Local QA",
          email: "qa@example.invalid",
          role: "owner",
          source: "development",
        }),
      ),
    { u: id(1), b: id(2) },
  );
  const page = await context.newPage(),
    errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const endpoint = `/api/products/${id(6)}/passport`,
    r = await context.request.get(base + endpoint);
  if (!r.ok()) throw Error(await r.text());
  let data = await r.json();
  data.product.title = "Green kurta · photo fixture";
  data.profile.components[0].category = "kurta";
  data.profile.catalogue_kind = "kurta";
  data.profile.components[0].region_slots.push({
    region_id: "neckline",
    kind: "neckline",
    label: "Neckline",
  });
  const observation = data.profile.observations.find(
    (o) => o.producer.kind === "model",
  );
  data.profile.observations.push({
    ...observation,
    observation_id: "neckline-candidate",
    target: {
      component_id: data.profile.components[0].component_id,
      region_id: "neckline",
    },
    attribute_key: "neckline.shape",
    value: "v_neck",
    evidence_ids: ["neckline-source"],
  });
  data.profile.evidence.push({
    evidence_id: "neckline-source",
    kind: "image_region",
    asset_id: "overview",
    page_number: null,
    bbox: null,
    description: "Whole saved source",
  });
  await page.route("**/api/workspace/bootstrap", (r) =>
    r.fulfill({
      json: {
        user: { id: id(1), role: "owner" },
        business: { id: id(3), name: "Local test" },
        entities: [{ id: id(4), name: "Main Store" }],
        locations: [
          { id: id(5), company_entity_id: id(4), name: "Main Store" },
        ],
        activeEntityId: id(4),
      },
    }),
  );
  await page.route("**" + endpoint + "*", (r) =>
    r.request().url().includes("view=stock")
      ? r.continue()
      : r.fulfill({ json: data }),
  );
  await page.route("**" + endpoint + "/photo/**", (r) =>
    r.fulfill({
      contentType: "image/png",
      body: fs.readFileSync(
        "/Users/maadhavangupta/Downloads/CS/threadflo/fixtures/visual-decomposition/kurta_front.png",
      ),
    }),
  );
  await page.route(
    "**/api/capture/profiles/" + data.profile.profile_id,
    async (r) => {
      if (r.request().method() === "POST") {
        const b = r.request().postDataJSON();
        if (b.action === "main_photo") {
          data.profile.photo_selection = {
            active_ids: ["overview", "border"],
            main_id: b.assetId,
          };
          data.profile.revision++;
        }
        if (b.action === "attach") {
          data.profile.assets.push({
            asset_id: b.assetId,
            kind: "image",
            roles: [b.role],
            component_ids: [b.componentId],
            origin: "store_upload",
            asset_version: "1",
          });
          data.profile.revision++;
        }
      }
      return r.fulfill({ json: { profile: data.profile } });
    },
  );
  await page.route("**/api/capture/assets", (r) =>
    r.fulfill({
      status: 503,
      json: { error: "Simulated offline upload; original retained" },
    }),
  );
  await page.route("**/api/capture/assets/recovered-photo/finalize", (r) =>
    r.fulfill({
      json: {
        status: "attached",
        profileId: data.profile.profile_id,
        runId: "photo-run",
      },
    }),
  );
  await page.route("**/api/capture/runs", (r) =>
    r.fulfill({ json: { id: "photo-run", stage: "waiting_for_worker" } }),
  );
  await page.route("**/api/capture/runs/photo-run", (r) =>
    r.fulfill({
      json: {
        id: "photo-run",
        status: "queued",
        stage: "waiting_for_worker",
        current_profile_revision: data.profile.revision,
      },
    }),
  );
  await page.goto(base + `/products/${id(6)}/passport`);
  await expect(page.locator(".pp-hero img")).toBeVisible({ timeout: 60000 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(
    () => document.querySelector(".pp-hero img")?.naturalWidth > 0,
  );
  expect(
    await page
      .locator(".pp-header h1")
      .evaluate((e) => getComputedStyle(e).fontFamily),
  ).toContain("Tiro");
  await page.screenshot({
    path: "/private/tmp/product-integration-1a.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "View original photo" }).click();
  await expect(
    page.getByRole("dialog", { name: "Product photos" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Zoom in", exact: true }).click();
  expect(
    await page.locator(".pp-viewer-stage img").getAttribute("style"),
  ).toContain("scale(1.5)");
  await page.getByRole("button", { name: "Next photo", exact: true }).click();
  await page.getByRole("button", { name: "Rotate view", exact: true }).click();
  await page.screenshot({ path: "/private/tmp/product-integration-1b.png" });
  await page.getByRole("button", { name: "Close image viewer" }).click();
  await page.getByRole("button", { name: /Neckline V neck/ }).click();
  await expect(
    page.getByText("No neckline saved yet", { exact: false }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Clear selected value" }),
  ).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Use V neck" })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Collar", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("img", { name: "Photo that produced this suggestion" }),
  ).toHaveAttribute("src", /overview/);
  await page.screenshot({ path: "/private/tmp/product-integration-1c.png" });
  await page.getByRole("button", { name: "Close detail review" }).click();
  await page.getByRole("button", { name: /COLOUR/ }).click();
  await page
    .getByRole("button", { name: "Sample garment colour from photo" })
    .click({ position: { x: 170, y: 200 } });
  await expect(
    page.getByRole("button", { name: /Choose sampled shade/ }).first(),
  ).toBeVisible();
  await page
    .getByRole("button", { name: /Choose sampled shade/ })
    .first()
    .click();
  await page.screenshot({
    path: "/private/tmp/product-integration-1d.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByRole("button", { name: "Add photo", exact: true }).click();
  await page
    .getByLabel("Choose product photo", { exact: true })
    .setInputFiles(
      "/Users/maadhavangupta/Downloads/CS/threadflo/fixtures/visual-decomposition/kurta_front.png",
    );
  await expect(
    page.getByRole("img", { name: "New photo preview" }),
  ).toBeVisible();
  await expect(page.getByText("Replace front", { exact: true })).toHaveCount(0);
  await page.screenshot({ path: "/private/tmp/product-integration-1e.png" });
  await page.getByRole("button", { name: "Save photo", exact: true }).click();
  await expect(
    page.getByRole("dialog", { name: "Add photo", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", {
      name: "Photo save needs attention",
      exact: true,
    }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Photo save needs attention", exact: true })
    .click();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await page.screenshot({
    path: "/private/tmp/product-integration-1f-failure.png",
  });
  await page.getByRole("button", { name: "Close photo status" }).click();
  await page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const q = indexedDB.open("threadflo-purchase-photos-v1");
        q.onsuccess = () => {
          const tx = q.result.transaction("photos", "readwrite"),
            store = tx.objectStore("photos"),
            r = store.getAll();
          r.onsuccess = () => {
            const row = r.result.find((x) => x.productPhoto);
            row.asset = {
              id: "recovered-photo",
              url: "/api/capture/assets/recovered-photo",
              pageId: "saved-page",
              version: 1,
            };
            row.status = "pending";
            store.put(row);
          };
          tx.oncomplete = resolve;
          tx.onerror = reject;
        };
      }),
  );
  await page.reload();
  await expect(
    page.getByRole("button", {
      name: /Photo saved · (Analysis waiting|Finding details)/,
    }),
  ).toBeVisible({ timeout: 60000 });
  await page
    .getByRole("button", {
      name: /Photo saved · (Analysis waiting|Finding details)/,
    })
    .click();
  await page.screenshot({ path: "/private/tmp/product-integration-1f.png" });
  await page.getByRole("button", { name: "Close photo status" }).click();
  for (const width of [320, 1440]) {
    await page.setViewportSize({ width, height: 740 });
    expect(
      await page.locator(".pp").evaluate((e) => e.scrollWidth <= e.clientWidth),
    ).toBe(true);
    await page.screenshot({
      path: "/private/tmp/product-integration-responsive-" + width + ".png",
      fullPage: true,
    });
  }
  await page.addStyleTag({
    content: ".pp {font-size:20px} .pp button {font-size:20px}",
  });
  expect(
    await page.locator(".pp").evaluate((e) => e.scrollWidth <= e.clientWidth),
  ).toBe(true);
  await page.screenshot({
    path: "/private/tmp/product-integration-large-text.png",
    fullPage: true,
  });
  expect(errors).toEqual([]);
  await browser.close();
  console.log(
    "PASS states 1a–1f, zoom/next/rotate/return, actual evidence identity, no irrelevant clear/collar, pixel shade, capture retained original/failure/recovery, 320/390/1440 and increased text. Mutations/uploads mocked; local stock service only.",
  );
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
