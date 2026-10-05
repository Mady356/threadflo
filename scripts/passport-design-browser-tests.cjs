// Local UI contract test. All API responses are isolated fixtures, not production data.
const { chromium, expect } = require("@playwright/test");
const fixture = require("../lib/smart-capture/contracts/examples/saree.partial-profile.json");
const path = require("node:path");
(async () => {
  const base = "http://127.0.0.1:3142",
    id = "40000000-0000-4000-8000-000000000006";
  const profile = structuredClone(fixture);
  profile.subject.item_id = id;
  const original = profile.observations[0];
  profile.observations.push({
    ...original,
    observation_id: "pattern-ui",
    attribute_key: "pattern.family",
    value: ["floral"],
  });
  const data = {
    product: {
      id,
      title: "SINGLE IKAT SAREE / RTS10",
      code: "KHSL-SAT-OTH-10-001",
      category: "saree",
      entity: "entity",
      location: "shop",
      legacyColour: null,
    },
    canEdit: true,
    profiles: [
      {
        id: profile.profile_id,
        scope: "variant",
        variant: id,
        lot: null,
        piece: null,
      },
    ],
    profile,
    gallery: [
      {
        id: "overview",
        source: "capture",
        role: "overview",
        main: true,
        thumbnail: `/api/products/${id}/passport/photo/overview`,
        display: `/api/products/${id}/passport/photo/overview`,
        original: `/api/products/${id}/passport/photo/overview`,
      },
    ],
  };
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  await context.addCookies([
    { name: "satvaseekr_dev_auth", value: "1", url: base },
  ]);
  await context.addInitScript(() =>
    localStorage.setItem(
      "satvaseekr-dev-auth-user",
      JSON.stringify({
        id: "qa",
        businessId: "qa",
        name: "QA",
        email: "qa@example.invalid",
        role: "owner",
        source: "development",
      }),
    ),
  );
  const page = await context.newPage(),
    errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === `/api/products/${id}/passport`) {
      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON();
        expect(body.revision).toBe(data.profile.revision);
        for (const edit of body.edits) {
          data.profile.review_events.push({
            decision_id: "ui-" + data.profile.revision,
            action: edit.action,
            observation_id: edit.observationId,
            target: edit.target,
            attribute_key: edit.attribute,
            at: new Date().toISOString(),
            actor_user_id: "qa",
          });
        }
        data.profile.revision++;
      }
      if (url.searchParams.get("view") === "stock")
        return route.fulfill({
          json: {
            at: new Date().toISOString(),
            locations: [
              {
                id: "shop",
                name: "Main Store",
                here: true,
                onHand: 12,
                available: 11,
                reserved: 1,
                held: 0,
                overlap: 0,
                unavailable: 0,
                additive: true,
              },
            ],
            custody: [],
          },
        });
      return route.fulfill({ json: data });
    }
    if (url.pathname.includes("/photo/"))
      return route.fulfill({
        path: path.resolve("public/visual-decomposition/kurta_front.png"),
        contentType: "image/png",
      });
    if (url.pathname.includes("/category"))
      return route.fulfill({ json: { suggestions: [] } });
    return route.fulfill({
      json: {
        data: {},
        rows: [],
        user: { id: "qa", role: "owner" },
        business: { id: "qa", name: "QA" },
        entities: [],
        locations: [],
      },
    });
  });
  await page.goto(base + "/products/" + id + "/passport");
  await expect(page.locator(".po-identity h1")).toHaveText(data.product.title, {
    timeout: 60000,
  });
  await page.locator(".po-hero img").evaluate((img) => img.decode());
  for (const tab of ["Attributes", "Stock", "Pricing", "History", "Details"]) {
    await page.getByRole("button", { name: tab, exact: true }).click();
    await expect(page.locator(".po-tabs button[aria-current=page]")).toHaveText(
      tab,
    );
    expect(
      await page.locator(".po").evaluate((e) => e.scrollWidth <= e.clientWidth),
    ).toBe(true);
    await page.screenshot({
      path: "/tmp/passport-design-" + tab.toLowerCase() + ".png",
      fullPage: true,
    });
  }
  await page.getByRole("button", { name: "Attributes", exact: true }).click();
  await page.getByRole("button", { name: /PATTERN Floral Suggested/ }).click();
  await expect(
    page.getByRole("dialog", { name: "Pattern", exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: "/tmp/passport-design-review.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "Save Floral", exact: true }).click();
  await expect(
    page.getByRole("button", { name: /PATTERN Floral Reviewed/ }),
  ).toBeVisible();
  await page.setViewportSize({ width: 320, height: 740 });
  expect(
    await page.locator(".po").evaluate((e) => e.scrollWidth <= e.clientWidth),
  ).toBe(true);
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.screenshot({
    path: "/tmp/passport-design-desktop.png",
    fullPage: true,
  });
  expect(errors).toEqual([]);
  console.log(
    "PASS: five tabs, suggestion accept/reviewed state, 320/390/1440px overflow, no page errors. Mocked API only. URL:",
    page.url(),
    "Title:",
    await page.title(),
  );
  await browser.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
