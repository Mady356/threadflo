import { expect, type Page } from "@playwright/test";

const ROUTES = {
  purchase_entry: "/purchase/purchase-entry",
  purchase_return: "/purchase/purchase-returns",
  job_issue: "/production/job-issue",
  job_receive: "/production/job-receive",
  godown_transfer: "/production/godown-transfer",
  sales_invoice: "/sales/record-sale",
  sales_return: "/sales/sales-returns",
} as const;

export type VoucherRoute = keyof typeof ROUTES;

/** Open the current Threadflo voucher. `/my-work` redirects to home and does not mount these forms. */
export async function openVoucher(page: Page, form: VoucherRoute) {
  await page.evaluate(() => {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key?.startsWith("threadflo:draft")) keys.push(key);
    }
    keys.forEach((key) => localStorage.removeItem(key));
  }).catch(() => undefined);
  await page.goto(ROUTES[form]);
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible({ timeout: 30_000 });
  const blocked = page.getByText("This form is not available for your role");
  if (await blocked.isVisible().catch(() => false)) {
    throw new Error(`${form} is not available for the signed-in role`);
  }
}

export async function chooseField(page: Page, label: string, option: string) {
  const select = page.getByLabel(label, { exact: true });
  await select.waitFor({ state: "visible", timeout: 20_000 });
  await expect.poll(async () => select.locator("option").allTextContents(), { timeout: 20_000 }).toContain(option);
  await select.selectOption({ label: option });
}

export async function chooseFirstRecord(page: Page, label: string) {
  const select = page.getByLabel(label, { exact: true });
  await select.waitFor({ state: "visible", timeout: 20_000 });
  await expect.poll(async () => select.locator("option").count(), { timeout: 20_000 }).toBeGreaterThan(1);
  await select.selectOption({ index: 1 });
}

async function openTab(page: Page, name: string) {
  await page.getByRole("tab", { name, exact: true }).click();
}

export async function addVoucherItem(page: Page, title: string, qty: string, rate?: string, qtyLabel = "Qty") {
  await openTab(page, "Items");
  await page.getByRole("button", { name: /Add item/i }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(/Search or design no/i).fill(title);
  await dialog.getByRole("button", { name: title }).click();
  await dialog.getByRole("button", { name: /^Done/ }).click();
  await page.getByRole("button", { name: title }).first().click();
  const line = page.getByRole("dialog");
  await line.getByLabel(qtyLabel, { exact: true }).fill(qty);
  if (rate !== undefined) await line.getByLabel("Rate", { exact: true }).fill(rate);
  await line.getByRole("button", { name: /^Done$/ }).click();
}

export async function setOpenLineQty(page: Page, title: string, qtyLabel: string, qty: string) {
  await openTab(page, "Items");
  await page.getByRole("button", { name: title }).first().click({ timeout: 20_000 });
  const line = page.getByRole("dialog");
  await line.getByLabel(qtyLabel, { exact: true }).fill(qty);
  await line.getByRole("button", { name: /^Done$/ }).click();
}

export async function confirmVoucher(page: Page, name: RegExp) {
  await openTab(page, "Review");
  const button = page.getByRole("button", { name });
  await button.waitFor({ state: "visible", timeout: 15_000 });
  if (await button.isDisabled()) {
    const alerts = await page.getByRole("alert").allTextContents();
    throw new Error(`Confirm stayed disabled. ${alerts.join(" | ")}`);
  }
  await button.click();
  const landed = await page.waitForURL(/\/r\//, { timeout: 45_000 }).then(() => true).catch(() => false);
  if (landed) return;
  const alerts = await page.getByRole("alert").allTextContents().catch(() => []);
  const status = await page.locator(".tf-badge").allTextContents().catch(() => []);
  throw new Error(`Voucher did not open a saved record. Alerts: ${alerts.join(" | ") || "none"}. Status: ${status.join(" | ") || "none"}.`);
}
