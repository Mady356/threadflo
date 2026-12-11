import { chromium, expect } from "@playwright/test";

const app = new URL(process.env.THREADFLO_ENGINEERING_ORIGIN ?? "http://127.0.0.1:3700");
const login = new URL(process.env.THREADFLO_ENGINEERING_BROWSER_LOGIN ?? "http://127.0.0.1:3701/__fixture/operator");
if ([app, login].some(url => url.protocol !== "http:" || url.hostname !== "127.0.0.1" || url.username || url.password)) {
  throw new Error("Use the loopback app and synthetic founder login.");
}
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const generic = new URL("/internal/control-room/goals", app).href;
const linked = generic + "?originKind=finding&originId=TF-13";
const workspace = /\/api\/internal\/engineering\/workspace$/;
let releaseEarlier;
const earlierCanFinish = new Promise(resolve => { releaseEarlier = resolve; });
try {
  const page = await browser.newPage();
  await page.goto(login.href);
  await page.route(/\/api\/internal\/engineering\/workspace\?originKind=finding&originId=TF-13$/, async route => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), online: true } });
  });
  const attempts = [];
  await page.route(workspace, async route => {
    if (route.request().method() !== "POST") return route.continue();
    const command = route.request().postDataJSON();
    attempts.push(command);
    if (command.origin) {
      await earlierCanFinish;
      return route.fulfill({ status: 409, json: { error: "origin_changed" } });
    }
    return route.fulfill({ status: 503, json: { error: "workspace_unavailable" } });
  });
  await page.goto(linked);
  const button = name => page.getByRole("button", { name, exact: true });
  await button("New goal").click();
  await expect(page).toHaveURL(generic);
  await page.goBack();
  await expect(page).toHaveURL(linked);
  await page.getByRole("textbox", { name: "Objective" }).fill("Earlier intake");
  await button("Start linked read-only discovery").click();
  await expect.poll(() => attempts.length).toBe(1);

  await page.goForward();
  await expect(page).toHaveURL(generic);
  const objective = page.getByRole("textbox", { name: "Objective" });
  await objective.fill("Uncertain later intake");
  const submit = button("Start read-only discovery");
  await submit.click();
  const uncertain = page.getByText("Command result unknown. Retry the same action to reuse its request key.");
  await expect(uncertain).toBeVisible();
  const earlierResponse = page.waitForResponse(response => response.status() === 409 && workspace.test(response.url()));
  releaseEarlier();
  await earlierResponse;
  await expect.poll(() => attempts.length).toBe(2);
  await submit.click();
  await expect(uncertain).toBeVisible();
  await expect.poll(() => attempts.length).toBe(3);
  expect(attempts[0].key).not.toBe(attempts[1].key);
  expect(attempts[2].key, "the earlier definitive response must preserve the later uncertain command's key").toBe(attempts[1].key);
  console.log("PASS a delayed response across intake navigation preserves the newer uncertain command's idempotency key");
} finally {
  releaseEarlier();
  await browser.close();
}
