/* Reviewer evidence only. Native and actual app captures remain unscaled;
 * preview-only Figma device chrome is documented, never implemented as UI. */
const fs = require("node:fs"),
  path = require("node:path"),
  { chromium } = require("@playwright/test");
const root = "/private/tmp/threadflo-production-amendment-qa",
  out = path.resolve("docs/design-review/production-amendments");
async function main() {
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch({
      executablePath:
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    }),
    page = await browser.newPage({
      viewport: { width: 812, height: 920 },
      deviceScaleFactor: 1,
    });
  try {
    for (let n = 1; n <= 6; n++) {
      const state = `PCE0${n}`,
        native = `${root}/native/${state}.png`,
        app = `${root}/${state}-app.png`;
      fs.copyFileSync(native, `${out}/${state}-figma.png`);
      fs.copyFileSync(app, `${out}/${state}-app.png`);
      const data = (p) =>
        `data:image/png;base64,${fs.readFileSync(p).toString("base64")}`;
      await page.setContent(
        `<style>body{margin:0;font:12px sans-serif;background:#e2e7ef;color:#1a1a2e}header{height:56px;padding:8px;box-sizing:border-box}main{display:flex;gap:16px;padding:0 8px}figure{margin:0;width:390px}figcaption{height:20px}img{display:block;width:390px;height:844px}</style><header>${state} · 390×844 unscaled. Figma has 32px preview-only device chrome.<br>Actual fictional records remain truthful; names, references, counts and wrapping differ.</header><main><figure><figcaption>Approved Figma</figcaption><img src="${data(native)}"></figure><figure><figcaption>Actual operational route → API → PostgreSQL</figcaption><img src="${data(app)}"></figure></main>`,
      );
      await page
        .locator("img")
        .evaluateAll((images) =>
          Promise.all(images.map((image) => image.decode())),
        );
      await page.screenshot({ path: `${out}/${state}-comparison.png` });
    }
  } finally {
    await browser.close();
  }
  console.log(
    "Created six unscaled native/app comparison pairs; visual acceptance requires inspection, not screenshot existence.",
  );
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
