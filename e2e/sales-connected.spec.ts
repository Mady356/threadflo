import { test, expect } from "@playwright/test";
test("connected Sales: persistence, required checkout details, confirmation and recovery", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(
    !process.env.THREADFLO_SALES_TEST_TOKEN,
    "Requires isolated Sales server",
  );
  expect(new URL(baseURL!).hostname).toBe("127.0.0.1");
  await context.setExtraHTTPHeaders({
    "x-sales-test-token": process.env.THREADFLO_SALES_TEST_TOKEN!,
  });
  await context.addCookies([
    { name: "satvaseekr_dev_auth", value: "1", url: baseURL! },
  ]);
  await context.addInitScript(() =>
    localStorage.setItem(
      "satvaseekr-dev-auth-user",
      JSON.stringify({
        id: "20000000-0000-4000-8000-000000000001",
        businessId: "20000000-0000-4000-8000-000000000002",
        name: "Test operator",
        email: "sales-fixture@example.invalid",
        role: "owner",
        source: "development",
      }),
    ),
  );
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(15000);
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 360, height: 780 },
    { width: 1440, height: 1000 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto("/sales");
    const button = page.getByRole("link", { name: "New sale", exact: true });
    await expect(button).toBeVisible({ timeout: 45000 });
    await expect(page.getByRole("link", {name:"Return",exact:true})).toHaveCount(0);
    await expect(page.locator(".sv-filters button")).toHaveCount(2);
    expect((await button.boundingBox())!.width).toBeLessThan(180);
    await expect(page.getByText("Loading sales…")).toHaveCount(0, {timeout:45000});
    await page.screenshot({
      path: `/private/tmp/sales-home-${viewport.width}.png`,
      animations: "disabled",
    });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("link", { name: "New sale", exact: true }).click();
  await expect(page.getByRole("tab", { name: "Show items" })).toBeVisible({
    timeout: 45000,
  });
  await page.locator(".sv-visit-context").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Wedding", exact: true }).click();
  await dialog.getByRole("button", { name: "Daughter", exact: true }).click();
  await dialog
    .getByLabel("Note", { exact: true })
    .fill("Looking for lightweight fabric");
  await page.screenshot({ path: "/private/tmp/sales-visit-context-390.png" });
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator(".sv-save")).toHaveText("Saved");
  const query = page.getByPlaceholder(
    /Search.*catalogue|Search items|Search styles/,
  );
  await query.fill("ST-019");
  const card = page
    .locator(".sv-product")
    .filter({ hasText: "ST-019" })
    .first();
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.locator(".sv-save")).toHaveText("Saved");
  await page.screenshot({ path: "/private/tmp/sales-catalogue-390.png" });
  await page.getByRole("button", { name: "View bill", exact: true }).click();
  await page.screenshot({ path: "/private/tmp/sales-bill-390.png" });
  await page
    .getByRole("button", { name: "Complete sale", exact: true })
    .click();
  await expect(dialog.getByRole("heading", { name: "Who is buying?" })).toBeVisible();
  await page.screenshot({path:"/private/tmp/sales-checkout-390.png"});
  await expect(dialog.getByRole("button", {name:"Continue to payment",exact:true})).toBeDisabled();
  await dialog.getByRole("button", {name:"Choose or add customer"}).click();
  await dialog.getByPlaceholder("Mobile number or customer name").fill("9999999000");
  await dialog.getByRole("button", {name:/Meena fixture/}).first().click();
  await dialog.getByRole("button", {name:"Continue to payment",exact:true}).click();
  await page.screenshot({ path: "/private/tmp/sales-payment-390.png" });
  let dropped = false;
  await page.route("**/api/sales/visits", async (route) => {
    if (
      route.request().method() === "POST" &&
      route.request().postDataJSON().action === "confirm" &&
      !dropped
    ) {
      dropped = true;
      const committed = await route.fetch();
      expect(committed.ok(), await committed.text()).toBe(true);
      await route.abort("failed");
    } else await route.continue();
  });
  await dialog
    .getByRole("button", { name: "Confirm and record", exact: true })
    .click();
  await expect(
    dialog.getByRole("button", { name: "Check saved result", exact: true }),
  ).toBeVisible({timeout:30000});
  await dialog
    .getByRole("button", { name: "Check saved result", exact: true })
    .click();
  await expect(page.getByText("Confirmed", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.screenshot({ path: "/private/tmp/sales-confirmed-390.png" });
  await page.reload();
  await expect(page.getByText("Confirmed", { exact: true })).toBeVisible();
  await expect(page.locator("[data-nextjs-dialog]")).toHaveCount(0);
  const visitId = new URL(page.url()).searchParams.get("visit");
  const invoice = await context.request.get(`/api/sales/visits/${visitId}/invoice`);
  expect(invoice.status(), await invoice.text()).toBe(200);
  expect(invoice.headers()["content-type"]).toBe("application/pdf");
  expect((await invoice.body()).subarray(0,4).toString()).toBe("%PDF");
  await page.evaluate(() => {
    (window as any).__handoffs=[];
    Object.defineProperty(navigator,"canShare",{configurable:true,value:()=>true});
    Object.defineProperty(navigator,"share",{configurable:true,value:async (data:any)=>{
      (window as any).__handoffs.push({text:data.text,url:data.url,files:(data.files || []).map((file:File)=>({name:file.name,type:file.type,size:file.size}))});
    }});
  });
  await page.getByRole("button", {name:"Share",exact:true}).click();
  await expect(dialog.getByRole("checkbox", {name:/Sale invoice/})).toHaveAttribute("aria-checked","true");
  await dialog.getByRole("checkbox", {name:/Threadflo record link/}).click();
  await expect(dialog.getByRole("status")).toContainText("1 file ready",{timeout:30000});
  await page.screenshot({path:"/private/tmp/sales-share-390.png"});
  expect(await page.evaluate(()=>(window as any).__handoffs.length)).toBe(0);
  await dialog.getByRole("button",{name:"Share",exact:true}).click();
  await expect(dialog).toHaveCount(0);
  const handoffs=await page.evaluate(()=>(window as any).__handoffs);
  expect(handoffs).toHaveLength(1);
  expect(handoffs[0].files).toHaveLength(1);
  expect(handoffs[0].files[0].type).toBe("image/png");
  expect(handoffs[0].files[0].name).toMatch(/_page-01\.png$/);
  // File bundles carry the record URL in text (Web Share targets vary on URL+files).
  expect(handoffs[0].text).toContain(`visit=${visitId}`);
  // A cancelled native sheet must not be described as delivery or close our chooser.
  await page.evaluate(()=>Object.defineProperty(navigator,"share",{configurable:true,value:async()=>{throw new DOMException("Cancelled","AbortError");}}));
  await page.getByRole("button",{name:"Share",exact:true}).click();
  await expect(dialog.getByRole("status")).toContainText("1 file ready",{timeout:30000});
  await dialog.getByRole("button",{name:"Share",exact:true}).click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  const all = await context.request.get("/api/sales/visits");
  const records = (await all.json()).visits;
  const pickup = records.find(
    (v: any) =>
      v.status === "confirmed" &&
      !v.fulfilled &&
      v.document.document.lines.some((l: any) => l.name === "Later pickup"),
  );
  expect(pickup).toBeTruthy();
  await page.goto(`/sales/record-sale?visit=${pickup.id}&action=collection`);
  await expect(
    dialog.getByRole("button", { name: /Select all ready/ }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: /Select all ready/ }).click();
  await page.screenshot({
    path: "/private/tmp/sales-collection-390.png",
    animations: "disabled",
  });
  await page.keyboard.press("Escape");
  await page.goto("/sales/sales-returns");
  await expect(page.getByPlaceholder(/Customer, mobile/)).toBeVisible();
  await page.screenshot({
    path: "/private/tmp/sales-return-picker-390.png",
    animations: "disabled",
  });
  const original = records.find(
    (v: any) =>
      v.status === "confirmed" &&
      v.document.document.lines.some((l: any) => l.name === "Preview saree"),
  );
  expect(original).toBeTruthy();
  await page.goto(`/sales/sales-returns?visit=${original.id}`);
  await page.getByLabel("Return quantity").fill("1");
  await page
    .getByRole("combobox", { name: "Condition", exact: true })
    .selectOption("Unworn, tags on");
  await page.getByLabel("Financial resolution").selectOption("Exchange");
  await page.screenshot({
    path: "/private/tmp/sales-return-review-390.png",
    animations: "disabled",
  });
  await page.getByRole("button", { name: "Choose replacement" }).click();
  await expect(page.getByRole("tab", { name: "Show items" })).toBeVisible();
  await page.getByPlaceholder("Search catalogue").fill("KS-208");
  await page
    .locator(".sv-product")
    .filter({ hasText: "KS-208" })
    .first()
    .getByRole("button", { name: "Add", exact: true })
    .click();
  await page.getByRole("button", { name: "View bill", exact: true }).click();
  await expect(page.getByText("Coming back", { exact: true })).toBeVisible();
  await expect(page.locator(".sv-save")).toHaveText("Saved");
  await page.screenshot({
    path: "/private/tmp/sales-exchange-390.png",
    animations: "disabled",
  });
  await page.getByRole("link", { name: "View original sale" }).click();
  await expect(page.getByLabel("Return quantity")).toHaveValue("1");
  await page.getByRole("button", { name: "Choose replacement" }).click();
  await expect(page.getByText("Coming back", { exact: true })).toBeVisible();
  await expect(page.locator(".sv-bill")).toContainText("KS-208");
  expect(errors).toEqual([]);
});
