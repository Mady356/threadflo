import { test, expect } from "@playwright/test";
test("Intelligence Ask + Reports: real local persistence and mobile flow", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(
    !process.env.THREADFLO_INTELLIGENCE_TEST_TOKEN,
    "Requires isolated Intelligence server",
  );
  expect(new URL(baseURL!).hostname).toBe("127.0.0.1");
  await context.setExtraHTTPHeaders({
    "x-intelligence-test-token": process.env.THREADFLO_INTELLIGENCE_TEST_TOKEN!,
  });
  await context.addCookies([
    { name: "satvaseekr_dev_auth", value: "1", url: baseURL! },
  ]);
  await context.addInitScript(() =>
    localStorage.setItem(
      "satvaseekr-dev-auth-user",
      JSON.stringify({
        id: "30000000-0000-4000-8000-000000000001",
        businessId: "30000000-0000-4000-8000-000000000002",
        name: "Test operator",
        email: "intelligence@example.invalid",
        role: "owner",
        source: "development",
      }),
    ),
  );
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(15000);
  for (const width of [390, 360, 1440]) {
    await page.setViewportSize({ width, height: width === 1440 ? 1000 : 844 });
    await page.goto("/intelligence");
    await expect(
      page.getByRole("heading", { name: "What would you like to know?" }),
    ).toBeVisible({ timeout: 45000 });
    await expect(
      page.getByLabel("Intelligence sections").getByRole("button"),
    ).toHaveCount(2);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: `/private/tmp/intelligence-welcome-${width}.png`,
      animations: "disabled",
    });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  const composer = page.getByRole("textbox", {
    name: "Ask about your business",
  });
  await composer.fill("My unsent thought");
  await page
    .getByRole("button", { name: "How are sales this month?", exact: true })
    .click();
  await expect(composer).toHaveValue(
    "My unsent thought\nHow are sales this month?",
  );
  await composer.fill("Review purchase");
  await page.getByRole("button", { name: "Send question" }).click();
  await expect(
    page.getByText("Which purchase do you mean?", { exact: false }),
  ).toBeVisible();
  await page.screenshot({
    path: "/private/tmp/intelligence-candidates-390.png",
  });
  await page
    .locator(".in-answer .in-row")
    .filter({ hasText: "0418" })
    .first()
    .click();
  await composer.fill("Set delivery to 850");
  await page.getByRole("button", { name: "Send question" }).click();
  await expect(page.locator(".in-proposal").last()).toBeVisible();
  await page.screenshot({
    path: "/private/tmp/intelligence-proposal-390.png",
    fullPage: true,
    animations: "disabled",
  });
  await page
    .locator(".in-proposal")
    .last()
    .getByText("Invoice evidence", { exact: true })
    .click();
  await expect(
    page.getByText("No extracted delivery evidence", { exact: false }).last(),
  ).toBeVisible();
  await page
    .locator(".in-proposal")
    .last()
    .getByRole("button", { name: "Edit", exact: true })
    .click();
  await page.getByLabel("Delivery charge", { exact: true }).fill("900");
  await page
    .getByRole("button", { name: "Review revised proposal", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  let dropped = false;
  await page.route("**/api/intelligence/workspace?*", async (route) => {
    const body = route.request().postDataJSON();
    if (body?.action === "proposal" && body.command === "apply" && !dropped) {
      dropped = true;
      const response = await route.fetch();
      expect(response.status()).toBe(200);
      await route.abort("failed");
      return;
    }
    await route.continue();
  });
  page.once("dialog", (dialog) => dialog.accept());
  await page
    .locator(".in-proposal")
    .last()
    .getByRole("button", { name: "Apply change", exact: true })
    .click();
  await expect(
    page.getByText("Outcome not yet confirmed.", { exact: false }),
  ).toBeVisible();
  await expect(
    page
      .locator(".in-proposal")
      .last()
      .getByRole("button", { name: "Edit", exact: true }),
  ).toHaveCount(0);
  await page
    .locator(".in-proposal")
    .last()
    .getByRole("button", { name: "Check status", exact: true })
    .click();
  await expect(
    page
      .locator(".in-proposal")
      .last()
      .getByRole("status")
      .filter({ hasText: /^Applied$/ }),
  ).toBeVisible();
  await page.unroute("**/api/intelligence/workspace?*");
  await page.screenshot({
    path: "/private/tmp/intelligence-applied-390.png",
    fullPage: true,
    animations: "disabled",
  });
  await page.getByRole("button", { name: "Chat history", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(
    page
      .getByRole("dialog")
      .getByRole("button", { name: "Review purchase", exact: false })
      .first(),
  ).toBeVisible();
  await page.screenshot({
    path: "/private/tmp/intelligence-history-390.png",
    animations: "disabled",
  });
  await page.keyboard.press("Escape");
  await page.reload();
  await page.getByRole("button", { name: "Chat history", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Review purchase", exact: false })
    .first()
    .click();
  await expect(page.locator(".in-question").first()).toHaveText(
    "Review purchase",
  );
  await page
    .getByLabel("Intelligence sections")
    .getByRole("button", { name: "Reports", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Reports", exact: true }),
  ).toBeVisible();
  await page.screenshot({ path: "/private/tmp/intelligence-library-390.png" });
  await page
    .getByRole("button", { name: "Sales summary", exact: false })
    .click();
  await expect(page.locator(".in-total")).toBeVisible();
  await page
    .getByRole("button", { name: "Report settings", exact: true })
    .click();
  await page.getByLabel("Period", { exact: true }).selectOption("fixed");
  await page.getByLabel("From", { exact: true }).fill("2026-09-01");
  await page.getByLabel("To", { exact: true }).fill("2026-09-30");
  await page.screenshot({
    path: "/private/tmp/intelligence-settings-390.png",
    animations: "disabled",
  });
  await page.getByRole("button", { name: "Show results", exact: true }).click();
  await expect(page.locator(".in-total")).toHaveText("₹12,48,600");
  await expect(page.getByText("412 invoices", { exact: false })).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  let queries = 0;
  page.on("request", (r) => {
    if (
      r.url().includes("/api/intelligence/workspace") &&
      r.postData()?.includes('"action":"report"')
    )
      queries++;
  });
  await page.getByRole("button", { name: "Table", exact: true }).click();
  await page.getByRole("button", { name: "Chart", exact: true }).click();
  expect(queries).toBe(0);
  await page.screenshot({
    path: "/private/tmp/intelligence-report-390.png",
    fullPage: true,
  });
  await page
    .getByRole("button", { name: "Save as report", exact: true })
    .click();
  await page
    .getByLabel("Name", { exact: true })
    .fill("September verified sales");
  await page.getByRole("button", { name: "Save a copy", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page
    .getByRole("button", { name: "Ask about this report", exact: true })
    .click();
  await expect(
    page.locator(".in-context").filter({ hasText: "snapshot" }),
  ).toBeVisible();
  await expect(composer).toHaveValue("Explain this report");
  await composer.fill('Sales sarees 2026-07-01 to 2026-07-31 by type');
  await page.getByRole('button',{name:'Send question'}).click();
  await expect(page.locator('.in-report').last().locator('.in-total')).toHaveText('₹3,84,200');
  await expect(page.locator('.in-report').last().getByText('Banarasi',{exact:true})).toBeVisible();
  await page.screenshot({path:'/private/tmp/intelligence-numerical-answer-390.png',fullPage:true,animations:'disabled'});
  await page.locator('.in-report').last().getByRole('button',{name:'Save as report',exact:true}).click();
  await page.getByRole('dialog').getByLabel('Name',{exact:true}).fill('Saree comparison');
  await page.getByRole('dialog').getByRole('button',{name:'Save report',exact:true}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await composer.fill('Keep this unsent question');
  await page.route('**/api/intelligence/workspace?view=records*',route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Deliberate local attachment failure'})}));
  await page.getByRole('button',{name:'Attach existing purchase',exact:true}).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('Attachment failed');
  await page.getByRole('dialog').getByRole('button',{name:'Close',exact:true}).click();
  await expect(composer).toHaveValue('Keep this unsent question');
  await page.unroute('**/api/intelligence/workspace?view=records*');
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect(errors).toEqual([]);
});
