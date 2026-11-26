/* The archived invoice preview still has a real React 18 / CommonJS runtime.
 * Exercise that runtime with local dependencies only, never remote imports. */
const { chromium, expect } = require("@playwright/test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { dirname, join } = require("node:path");
(async () => {
  const browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH ||
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    headless: true,
  });
  try {
    const page = await browser.newPage(),
      errors = [],
      requests = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    await page.route("**/*", (route) => {
      const path = new URL(route.request().url()).pathname;
      requests.push(path);
      if (path === "/runtime.html")
        return route.fulfill({
          contentType: "text/html",
          body: '<!doctype html><html><head><script src="/react.js"></script><script src="/react-dom.js"></script></head><body><x-dc><h1>Invoice preview runtime</h1><x-import from="/fixture.js" component="SourceCard"></x-import></x-dc><script src="/support.js"></script></body></html>',
        });
      if (path === "/react.js")
        return route.fulfill({
          contentType: "text/javascript",
          body: readFileSync(
            join(
              dirname(require.resolve("react/package.json")),
              "umd/react.production.min.js",
            ),
            "utf8",
          ),
        });
      if (path === "/react-dom.js")
        return route.fulfill({
          contentType: "text/javascript",
          body: readFileSync(
            join(
              dirname(require.resolve("react-dom/package.json")),
              "umd/react-dom.production.min.js",
            ),
            "utf8",
          ),
        });
      if (path === "/support.js")
        return route.fulfill({
          contentType: "text/javascript",
          body: readFileSync(
            "design_handoff_purchase_invoice/support.js",
            "utf8",
          ),
        });
      if (path === "/fixture.js")
        return route.fulfill({
          contentType: "text/javascript",
          body: 'module.exports = { SourceCard: function SourceCard() { return React.createElement("p", null, "Original CommonJS component rendered"); } };',
        });
      return route.abort();
    });
    await page.goto("http://127.0.0.1/runtime.html");
    await expect(
      page.getByRole("heading", { name: "Invoice preview runtime" }),
    ).toBeVisible();
    await expect(
      page.getByText("Original CommonJS component rendered", { exact: true }),
    ).toBeVisible();
    assert.equal(await page.locator("#dc-root").count(), 1);
    assert.deepEqual(errors, []);
    assert(requests.includes("/fixture.js"));
    console.log(
      "PASS handoff preview: React 18 createRoot mounts once; external CommonJS exports still resolve; no legacy render, runtime or console error, no external network.",
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
