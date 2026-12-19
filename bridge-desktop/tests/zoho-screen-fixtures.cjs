const { chromium } = require("playwright");
const { build } = require("esbuild");
const assert = require("node:assert/strict");
const { mkdtemp, writeFile, cp } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const ids = ["2910:9560", "2910:9591", "2910:9615", "2910:9649", "2910:9689", "2915:10204", "2915:10260", "2915:10298", "2915:10344", "2915:10393", "2915:10432", "2915:10472", "2923:10069", "2923:10093", "2923:10126", "2923:10178", "2923:10221", "2923:10248"];
(async () => {
  const out = process.env.BRIDGE_SCREENSHOT_DIR || await mkdtemp(path.join(tmpdir(), "bridge-zoho-frames-"));
  const working = await mkdtemp(path.join(tmpdir(), "bridge-zoho-render-"));
  const dist = path.join(__dirname, "../dist");
  await cp(path.join(dist, "renderer.css"), path.join(working, "renderer.css"));
  await cp(path.join(dist, "fonts"), path.join(working, "fonts"), { recursive: true });
  await build({ entryPoints: [path.join(__dirname, "zoho-screen-harness.tsx")], outfile: path.join(working, "fixture.js"), platform: "browser", bundle: true, jsx: "automatic" });
  await writeFile(path.join(working, "index.html"), '<!doctype html><html lang="en"><head><link rel="stylesheet" href="./renderer.css"></head><body><div id="root"></div><script src="./fixture.js"></script></body></html>');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1040, height: 680 } });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("request", (request) => assert.equal(request.url().startsWith("file:"), true));
    for (const frame of ids) {
      await page.goto(pathToFileURL(path.join(working, "index.html")).href + "?frame=" + encodeURIComponent(frame));
      await page.getByRole("heading", { level: 1 }).waitFor();
      await page.evaluate(() => document.fonts.ready);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await page.screenshot({ path: path.join(out, "zoho-" + frame.replace(":", "-") + ".png") });
    }
    assert.deepEqual(errors, []);
    console.log(`Rendered ${ids.length} Zoho design states through the desktop components with isolated fixture data in ${out}.`);
  } finally { await browser.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
