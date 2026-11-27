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
    await page.getByRole("button", { name: "Pair this computer", exact: true }).click();
    await page
      .getByRole("heading", { name: "Pair this computer", exact: true })
      .waitFor();
    console.log("cold_visible_ms", Math.round(performance.now() - start));
    await page.screenshot({
      path: path.join(os.tmpdir(), "threadflo-desktop-pairing.png"),
    });
    const status = await page.evaluate(() => window.threadfloBridge.status());
    assert.equal(typeof status.paired, "boolean");
    assert.equal(status.desktopVersion, require("../package.json").version);
    assert.equal(status.version, require("../package.json").version);
    assert.equal(status.paired, false, "isolated test profile must never be registered");
    console.log("native status", status);
    assert.equal(await page.getByRole("navigation").count(), 0, "unpaired devices cannot navigate to printers or ERP");
    assert.equal(await page.getByRole("textbox").count(), 1, "pairing asks only for the code");
    assert.equal(await page.getByRole("button", { name: "Connect", exact: true }).isDisabled(), true);
    await page.getByLabel("Pairing code").fill("TF-ABC-234");
    assert.equal(await page.getByRole("button", { name: "Connect", exact: true }).isEnabled(), true);
    // Never redeem a real code in an unpaired native smoke test.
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
