import { chromium, expect } from "@playwright/test";

const [first, second, finding, extra] = process.argv.slice(2);
const id = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
if (extra || first === second || !id.test(first ?? "") || !id.test(second ?? "") || !/^TF-[A-Z]?\d{2}$/.test(finding ?? "")) {
  throw new Error("Pass distinct linked goal IDs and their finding ID.");
}
function loopback(value) {
  const url = new URL(value);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || url.username || url.password) {
    throw new Error("Browser acceptance requires a loopback app and synthetic founder session.");
  }
  return url;
}
const origin = loopback(process.env.THREADFLO_ENGINEERING_ORIGIN ?? "http://127.0.0.1:3700").origin;
const room = origin + "/internal/control-room";
const workspace = room + "/goals";
const goal = id => workspace + "?id=" + id;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
try {
  const page = await browser.newPage({ storageState: process.env.THREADFLO_ENGINEERING_BROWSER_STATE });
  if (process.env.THREADFLO_ENGINEERING_BROWSER_LOGIN) {
    await page.goto(loopback(process.env.THREADFLO_ENGINEERING_BROWSER_LOGIN).href);
  }
  const [a, b] = await Promise.all([first, second].map(async id => {
    const response = await page.request.get(origin + "/api/internal/engineering/workspace?id=" + id);
    if (!response.ok()) throw new Error("The authorized local goal could not be read.");
    const { selected } = await response.json();
    if (selected?.id !== id || selected.origin?.captured?.id !== finding) {
      throw new Error("Both goals must be linked to the selected finding.");
    }
    return selected.objective;
  }));
  const heading = name => page.getByRole("heading", { name, exact: true });
  const show = async (id, objective) => {
    await expect(page).toHaveURL(goal(id));
    await expect(heading(objective)).toBeVisible();
    await expect(page.getByRole("region", { name: "Linked goal intake" })).toHaveCount(0);
  };

  await page.goto(goal(first));
  await show(first, a);
  await page.getByRole("button", { name: new RegExp("^" + b.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) }).click();
  await show(second, b);
  await page.goBack();
  await show(first, a);
  await page.goForward();
  await show(second, b);
  await page.reload();
  await show(second, b);

  await page.getByRole("button", { name: "New goal", exact: true }).click();
  await expect(page).toHaveURL(workspace);
  await expect(heading("Describe the outcome")).toBeVisible();
  await page.reload();
  await expect(heading("Describe the outcome")).toBeVisible();
  await page.goBack();
  await show(second, b);

  await page.getByRole("link", { name: "finding " + finding, exact: true }).click();
  await expect(page).toHaveURL(room + "?finding=" + finding);
  await page.getByRole("region", { name: "Linked engineering work" })
    .getByRole("link", { name: "Create engineering goal" }).click();
  const intake = page.getByRole("region", { name: "Linked goal intake" });
  await expect(intake.getByText(finding, { exact: true })).toBeVisible();
  const linked = page.url();
  await intake.locator('a[href="/internal/control-room/goals?id=' + first + '"]').click();
  await show(first, a);
  await page.goBack();
  await expect(page).toHaveURL(linked);
  await expect(intake.getByText(finding, { exact: true })).toBeVisible();
  console.log("PASS direct goal, switching, Back, Forward, reload, New goal, origin link, and opening existing linked work");
} finally {
  await browser.close();
}
