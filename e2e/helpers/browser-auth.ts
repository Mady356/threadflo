import type { Page } from "@playwright/test";

/** UI login — AuthForm labels: Work email / Password / Login. */
export async function loginAs(page: Page, email: string, password: string) {
  await page.goto("/login", { waitUntil: "domcontentloaded" });
  // Controlled inputs reset when React hydrates. Filling before that
  // submits an empty form and the URL stays on /login.
  await page.waitForFunction(() => {
    const form = document.querySelector("form");
    if (!form) return false;
    return Object.keys(form).some((key) => key.startsWith("__reactProps") || key.startsWith("__reactFiber"));
  }, undefined, { timeout: 30_000 });
  await preferDesktopWorkerForms(page);
  const emailInput = page.getByLabel(/Work email/i);
  const passwordInput = page.getByLabel(/^Password$/i);
  await emailInput.fill(email);
  await passwordInput.fill(password);
  await page.getByRole("button", { name: /^(Login|Sign in|Continue)$/i }).click();
  await page.waitForURL((url) => !url.pathname.includes("/login"), { timeout: 45_000 });
  await preferDesktopWorkerForms(page);
  // Settle post-login redirects so a subsequent goto is not aborted.
  await page.waitForLoadState("domcontentloaded").catch(() => undefined);
  await page.waitForTimeout(200);
}

/** Wait for a successful `/api/operational/query` hydrate. */
export async function waitForOperationalHydrate(page: Page) {
  await page.waitForResponse(
    (res) => res.url().includes("/api/operational/query") && res.status() === 200,
    { timeout: 60_000 },
  ).catch(() => undefined);
  await page.waitForTimeout(500);
}

/**
 * Clear operational local caches only.
 * Does NOT remove Supabase auth keys (`sb-*` / `supabase.*`).
 */
export async function clearOperationalLocalCache(page: Page) {
  const clear = () => page.evaluate(() => {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key) keys.push(key);
    }
    for (const key of keys) {
      if (key.startsWith("sb-") || key.startsWith("supabase.")) continue;
      if (
        key === "satvaseekr_os_local_data_v1"
        || key.startsWith("satvaseekr-worker-")
        || key.startsWith("satvaseekr:last_opened")
      ) {
        localStorage.removeItem(key);
      }
    }
  });

  // Post-login client redirects can destroy the evaluate context; retry briefly.
  let lastError: unknown;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      await page.waitForLoadState("domcontentloaded").catch(() => undefined);
      await clear();
      return;
    } catch (error) {
      lastError = error;
      const message = error instanceof Error ? error.message : String(error);
      if (!/Execution context was destroyed|Target closed|navigation/i.test(message) || attempt === 3) {
        throw error;
      }
      await page.waitForTimeout(250 * (attempt + 1));
    }
  }
  throw lastError;
}

async function stablePageEvaluate<T>(page: Page, fn: () => T | Promise<T>): Promise<T>;
async function stablePageEvaluate<T, A>(page: Page, fn: (arg: A) => T | Promise<T>, arg: A): Promise<T>;
async function stablePageEvaluate<T, A>(page: Page, fn: ((arg: A) => T | Promise<T>) | (() => T | Promise<T>), arg?: A): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      await page.waitForLoadState("domcontentloaded").catch(() => undefined);
      if (arguments.length >= 3) {
        return await page.evaluate(fn as (arg: A) => T | Promise<T>, arg as A);
      }
      return await page.evaluate(fn as () => T | Promise<T>);
    } catch (error) {
      lastError = error;
      const message = error instanceof Error ? error.message : String(error);
      if (!/Execution context was destroyed|Target closed|navigation/i.test(message) || attempt === 3) {
        throw error;
      }
      await page.waitForTimeout(250 * (attempt + 1));
    }
  }
  throw lastError;
}

/** Prefer laptop Worker forms (not phone-framed MobileWorkerOS) for Playwright. */
export async function preferDesktopWorkerForms(page: Page) {
  await stablePageEvaluate(page, () => {
    window.localStorage.setItem("satvaseekr-worker-form-mode", "laptop");
  });
}

/** Open a Worker form tab via `/my-work?form=` (clears prior open-tab state to avoid hidden duplicate forms). */
export async function openWorkerForm(page: Page, formKey: string) {
  await preferDesktopWorkerForms(page);
  await stablePageEvaluate(page, (key) => {
    const prefixes = ["satvaseekr-worker-open-workspace-tabs", "satvaseekr-worker-active-workspace-tab", "satvaseekr:last_opened_operational_form_key"];
    for (let i = localStorage.length - 1; i >= 0; i -= 1) {
      const k = localStorage.key(i);
      if (!k) continue;
      if (prefixes.some((p) => k.startsWith(p))) localStorage.removeItem(k);
    }
    localStorage.setItem("satvaseekr:last_opened_operational_form_key:u-owner", key);
  }, formKey);
  await page.goto(`/my-work?form=${formKey}`);
  await waitForOperationalHydrate(page);
}

/** Assert StatusLine contains a success/error pattern. */
export async function expectStatusContains(page: Page, pattern: RegExp, timeout = 60_000) {
  try {
    await page.locator("p").filter({ hasText: pattern }).first().waitFor({ state: "visible", timeout });
  } catch (error) {
    const texts = await page.locator("p").allTextContents().catch(() => []);
    throw new Error(`Status did not match ${pattern}. Paragraphs: ${JSON.stringify(texts.slice(0, 25))}. ${error instanceof Error ? error.message : error}`);
  }
}

/** Fill the visible barcode field and Scan / Enter (ignore hidden sibling tabs). */
export async function fillBarcodeAndScan(page: Page, barcode: string) {
  const input = page.locator('input[placeholder*="Scan"]:visible').first();
  await input.waitFor({ state: "visible", timeout: 15_000 });
  await input.scrollIntoViewIfNeeded().catch(() => undefined);
  await input.fill(barcode);
  const scanBtn = page.getByRole("button", { name: /^Scan$/i }).locator("visible=true").first();
  if (await scanBtn.count()) await scanBtn.click();
  else await input.press("Enter");
  await page.waitForTimeout(400);
}

/**
 * If purchase UI shows Item Master gate, create a Finished item.
 * (Item Master is client-local; Create Item attaches itemMasterId on the row.)
 */
export async function resolvePurchaseItemMasterIfNeeded(page: Page, productTitle: string) {
  const gate = page.getByText(/Item Master needed|not in Item Master|still need Item Master|Link pending/i).first();
  if (!(await gate.isVisible().catch(() => false))) return;

  const openBtn = page.getByRole("button", { name: /Item Master needed|Link pending/i }).first();
  if (await openBtn.count()) await openBtn.click();

  const nameInput = page.getByPlaceholder(/Item name|description/i).first();
  if (await nameInput.count()) await nameInput.fill(productTitle);

  const typeSelect = page.locator("select").filter({ hasText: /Raw|Finished|Semi/i }).first();
  if (await typeSelect.count()) {
    await typeSelect.selectOption({ label: "Finished" }).catch(async () => {
      await typeSelect.selectOption({ value: "Finished" }).catch(() => undefined);
    });
  }

  const createBtn = page.getByRole("button", { name: /^Create Item$/i });
  if (await createBtn.count()) {
    await createBtn.click();
    await page.waitForTimeout(600);
  }
}
