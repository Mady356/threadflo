const { _electron } = require("playwright");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");
(async () => {
  const profile = fs.mkdtempSync(
    path.join(os.tmpdir(), "threadflo-desktop-profile-"),
  );
  const start = performance.now();
  const app = await _electron.launch({
    executablePath: require("electron"),
    args: [path.resolve(__dirname, "..")],
    env: { ...process.env, THREADFLO_BRIDGE_TEST_PROFILE: profile },
  });
  try {
    app
      .process()
      .stdout.on("data", (chunk) =>
        console.log("main_metrics", chunk.toString().trim()),
      );
    const page = await app.firstWindow();
    const errors = [];
    page.on("console", (message) => {
      if (message.text().includes("bridge_navigation_ms"))
        console.log("renderer_metric", message.text());
    });
    page.on("pageerror", (e) => errors.push(e.message));
    await page
      .getByRole("heading", { name: "Printers & Queue", exact: true })
      .waitFor();
    console.log("cold_visible_ms", Math.round(performance.now() - start));
    await page.screenshot({
      path: path.join(os.tmpdir(), "threadflo-desktop-printers.png"),
    });
    const status = await page.evaluate(() => window.threadfloBridge.status());
    assert.equal(typeof status.paired, "boolean");
    assert.equal(status.desktopVersion, "0.2.0");
    assert.equal(status.version, "0.2.0");
    assert.equal(status.paired, false, "isolated test profile must never be registered");
    console.log("native status", status);
    const dialog = page.getByRole("dialog");
    if (await dialog.isVisible())
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await page.screenshot({
      path: path.join(os.tmpdir(), "threadflo-desktop-printers.png"),
    });
    console.log(
      "navigation_count",
      await page.getByRole("navigation").getByRole("button").count(),
    );
    assert.equal(await page.getByRole("navigation").getByRole("button").count(), 2);
    const navStart = performance.now();
    await page
      .getByRole("button", { name: "ERP Connection", exact: true })
      .click();
    await page
      .getByRole("heading", { name: "ERP & Accounting", exact: true })
      .waitFor();
    console.log("warm_navigation_ms", Math.round(performance.now() - navStart));
    await page.screenshot({
      path: path.join(os.tmpdir(), "threadflo-desktop-erp.png"),
    });
    await page.getByRole("button", { name: "Connect", exact: true }).click();
    await page
      .getByRole("heading", { name: "Register this computer" })
      .waitFor();
    console.log(
      "title",
      await page.title(),
      "url",
      page.url(),
      "errors",
      errors,
    );
    console.log(
      "renderer_boundary",
      await page.evaluate(() => ({
        require: typeof window.require,
        process: typeof window.process,
        methods: Object.keys(window.threadfloBridge),
      })),
    );
    assert.equal(await page.title(), "Threadflo Bridge");
    assert.ok(page.url().startsWith("file://"));
    assert.deepEqual(errors, []);
    assert.equal(await page.evaluate(() => typeof window.require), "undefined");
    assert.equal(await page.evaluate(() => typeof window.process), "undefined");
  } finally {
    await app.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
