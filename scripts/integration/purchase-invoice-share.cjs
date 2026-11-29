const assert = require("node:assert/strict");
const { expect } = require("@playwright/test");

async function checkInvoiceShare(page, preview, screenshot) {
  // This adapter observes the browser boundary. It opens no external destination.
  await page.evaluate(() => {
    Object.defineProperty(navigator, "canShare", {
      configurable: true,
      value: (data) => data.files?.length === 1,
    });
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: async (data) => {
        window.purchaseShareFile = data.files[0];
      },
    });
  });
  const share = preview.getByRole("button", {
    name: "Share invoice",
    exact: true,
  });
  await share.click();
  const dialog = preview.getByRole("dialog", {
    name: "Share invoice",
    exact: true,
  });
  const link = dialog.getByRole("link");
  await expect(link).toHaveAttribute("download", /\.pdf$/i);
  await expect(dialog.getByRole("status")).toHaveText(
    "Choose an app in your device’s share sheet.",
  );
  const bytes = await link.evaluate(async (anchor) => {
    const downloaded = new Uint8Array(
      await (await fetch(anchor.href)).arrayBuffer(),
    );
    const sent = window.purchaseShareFile;
    const handed = new Uint8Array(await sent.arrayBuffer());
    return {
      pdf: String.fromCharCode(...downloaded.slice(0, 5)),
      same:
        downloaded.length === handed.length &&
        downloaded.every((v, i) => v === handed[i]),
      sameName: sent.name === anchor.download,
      type: sent.type,
    };
  });
  assert.deepEqual(bytes, {
    pdf: "%PDF-",
    same: true,
    sameName: true,
    type: "application/pdf",
  });
  // Figma specifies the application card. The OS-owned share target is outside this image.
  await page.mouse.move(0, 0);
  await screenshot(dialog);
  const back = dialog.getByRole("button", {
    name: "Back to invoice",
    exact: true,
  });
  await back.click();
  await expect(share).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: undefined,
    });
  });
  await share.click();
  await expect(dialog.getByRole("status")).toContainText("Download");
  await expect(link).toHaveAttribute("download", /\.pdf$/i);
  await back.click();
  await expect(share).toBeVisible();
}
module.exports = { checkInvoiceShare };
