/** Genuine-route evidence only. Provenance does not certify visual parity. */
const { writeFileSync, readFileSync } = require("node:fs");
const { basename } = require("node:path");
const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const assert = require("node:assert/strict");
const frames = {
  "local-manual-new-supplier": "2387:6041", "local-manual-new-supplier-selected": "2387:6054", "local-purchase-records": "2387:8335",
  "home-populated": "2387:557", "home-search": "2387:569", "home-no-matches": "2387:581",
  "return-picker-none": "2387:596", "return-picker-selected": "2387:609",
  "return-picker-second": "2387:622", "return-picker-third": "2387:635", "return-picker-empty": "2387:648",
  "manual-details": "2387:5612", "manual-supplier-selected": "2387:5724", "supplier-search": "2387:5665",
  "manual-supplier-search": "2387:5665", "manual-new-item-empty": "2387:5845", "manual-retained-invoice": "2387:1838",
  "new-supplier": "2387:6041", "supplier-duplicate": "2387:5665",
  "saved-item-picker-empty": "2387:5703", "more-item-details": "2387:2230", "manual-new-item": "2387:5909",
  "review-collapsed-items": "2387:5973", "review-expanded-item": "2387:2410", "review-photo-items": "2387:2047", "review-photo-expanded": "2387:2410",
  "add-colour": "2387:2484", "item-note": "2387:2691", "photo-item-note": "2387:2691", "item-photo-camera": "2387:2601", "item-photo-review": "2387:2615",
  "same-design-match": "2387:2326", "same-design-colours": "2387:2410",
  "received-full": "2387:4277", "received-partial-explicit": "2387:4286", "received-extra-location-explicit": "2387:4295",
  "received-existing-16-of-20": "2387:4671", "received-existing-20-of-20": "2387:4680", "same-record-received-complete": "2387:4739",
  "return-invalid": "2387:9327", "return-no-items": "2387:9398", "return-one-item": "2387:9277",
  "return-item-note": "2387:9427", "return-one-item-saved-note": null, "recorded-partial": "2387:4689", "share-adjustment": "2387:8254",
  "purchase-linked-history": "2387:10074",
  "return-multiple-items-locations": "2387:9352", "return-multiple-items-source": "2387:9352", "return-review": "2387:9762", "return-recorded": "2387:9882",
  "supplier-credit-note": "2387:10137", "return-credit-linked": "2387:10101", "share-return": "2387:8239",
  "amount-correction": "2387:10003", "correction-review": "2387:10027", "correction-recorded": "2387:10041",
  "camera-empty": "2387:1550", "camera-one-page": "2387:1117", "camera-three-pages": "2387:1251",
  "camera-pages-review": null, "reading-paused": "2387:1557", "reading-original-retained": "2387:1557",
  "original-invoice-viewer": "2387:8161",
  "purchase-home": "2387:557", "purchase-review": "2387:5973", "purchase-short": "2387:4286",
  "purchase-preview": "2387:3283", "purchase-preview-partial-source": "2387:3283", "purchase-recorded": "2387:7291", "purchase-label-quantities": "2387:7604",
  "purchase-label-preview": "2387:7640", "purchase-labels": "2387:7640", "purchase-naming-unavailable": "2389:6913",
};
exports.installPurchaseEvidence = (page, { out, fixtureIdentity }) => {
  const screenshot = page.screenshot.bind(page);
  const records = [], consoleMessages = [];
  page.on("console", (message) => {
    if (["error", "warning"].includes(message.type())) consoleMessages.push({ level: message.type(), text: message.text() });
  });
  const baseCommit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  const hash = createHash("sha256");
  const paths = [...new Set(execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "--", "app", "components", "lib", "scripts", "public/approved"], { encoding: "utf8" }).trim().split("\n").filter(Boolean))].sort();
  for (const path of paths) { hash.update(path); hash.update(readFileSync(path)); }
  const sourceFingerprint = hash.digest("hex");
  page.screenshot = async (options) => {
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all([...document.images].filter((img) => new URL(img.src, location.href).pathname.startsWith("/approved/")).map((img) => img.decode()));
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    const identity = await page.evaluate(() => ({
      title: document.title,
      headings: [...document.querySelectorAll("h1")].map((heading) => heading.textContent),
      nodeAnnotations: [...new Set([...document.querySelectorAll("[data-figma-node]")].map((node) => node.getAttribute("data-figma-node")))],
      frameworkOverlay: Boolean(document.querySelector("nextjs-portal")?.shadowRoot?.querySelector("[data-nextjs-dialog-overlay]")),
    }));
    assert(identity.headings.some(Boolean), "Screenshot has a meaningful application heading");
    assert(!identity.frameworkOverlay, "Screenshot has no framework error overlay");
    const result = await screenshot(options), file = basename(options.path);
    const state = file.replace(/-(?:320|360|390|412|430|1440)\.png$/, "").replace(/\.png$/, "");
    const nodeState = /^node-(\d+)-(\d+)$/.exec(state);
    const record = { file, state, figmaNode: frames[state] || (nodeState ? `${nodeState[1]}:${nodeState[2]}` : null), route: new URL(page.url()).pathname + new URL(page.url()).search, viewport: page.viewportSize(), fixtureIdentity, baseCommit, sourceFingerprint, capturedAt: new Date().toISOString(), ...identity };
    records.push(record);
    writeFileSync(options.path + ".json", JSON.stringify(record, null, 2));
    writeFileSync(out + "/screenshot-provenance.json", JSON.stringify({ records, consoleMessages, visualAcceptance: "Separate independent comparison required; no automatic PASS." }, null, 2));
    return result;
  };
};
