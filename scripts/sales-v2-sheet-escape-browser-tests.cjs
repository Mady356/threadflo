/* Canonical component runtime regression, not merchant-state parity evidence.
 * Uses the actual Sheet and ProductionFlow, bundled without adding a route. */
const { build } = require("esbuild"),
  { chromium, expect } = require("@playwright/test"),
  assert = require("node:assert/strict"),
  path = require("node:path");
(async () => {
  const root = path.resolve(__dirname, "..");
  const bundle = await build({
    stdin: {
      contents: `import React,{useState} from 'react';globalThis.React=React;import{createRoot}from'react-dom/client';import{Sheet}from'./components/threadflo/ui';import{ProductionFlow}from'./components/threadflo/production/ProductionFlow';function App(){const[parent,P]=useState(false),[sheet,S]=useState(false),[paused,Q]=useState(false);return <><button id="single" onClick={()=>{P(false);Q(false);S(true)}}>Open single</button><button id="nested" onClick={()=>P(true)}>Open parent</button>{parent?<ProductionFlow label="Actual parent" onClose={()=>P(false)}><button id="normal" onClick={()=>{Q(false);S(true)}}>Open child</button><button id="paused" onClick={()=>{Q(true);S(true)}}>Open paused child</button>{sheet?<Sheet title="Actual child" paused={paused} onClose={()=>S(false)}><input aria-label="First field"/><button onClick={()=>Q(false)}>Finish pending</button></Sheet>:null}</ProductionFlow>:sheet?<Sheet title="Actual single" onClose={()=>S(false)}><input aria-label="First field"/></Sheet>:null}</>};createRoot(document.getElementById('root')).render(<App/>);`,
      resolveDir: root,
      loader: "tsx",
    },
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"test"' },
    banner: { js: "globalThis.process = {env:{NODE_ENV:'test'}};" },
    loader: { ".css": "empty" },
    tsconfig: path.join(root, "tsconfig.json"),
    logLevel: "silent",
  });
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  try {
    const page = await browser.newPage({
        viewport: { width: 390, height: 844 },
      }),
      errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/*", (route) => route.abort());
    await page.setContent('<html><body><div id="root"></div></body></html>');
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        ),
    );
    assert.deepEqual(
      errors,
      [],
      "Canonical component bundle must render before interaction",
    );
    await page.locator("#single").click();
    await expect(
      page.getByRole("dialog", { name: "Actual single", exact: true }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(
      page.getByRole("dialog", { name: "Actual single", exact: true }),
    ).toHaveCount(0);
    await expect(page.locator("#single")).toBeFocused();
    await page.locator("#nested").click();
    const parent = page.getByRole("dialog", {
      name: "Actual parent",
      exact: true,
    });
    await parent.locator("#normal").click();
    await expect(
      page.getByRole("dialog", { name: "Actual child", exact: true }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(
      page.getByRole("dialog", { name: "Actual child", exact: true }),
    ).toHaveCount(0);
    await expect(parent).toBeVisible();
    await expect(parent.locator("#normal")).toBeFocused();
    await parent.locator("#paused").click();
    await page.keyboard.press("Escape");
    await expect(
      page.getByRole("dialog", { name: "Actual child", exact: true }),
    ).toBeVisible();
    await expect(parent).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Close", exact: true }),
    ).toBeDisabled();
    await page
      .getByRole("button", { name: "Finish pending", exact: true })
      .click();
    await page.keyboard.press("Escape");
    await expect(
      page.getByRole("dialog", { name: "Actual child", exact: true }),
    ).toHaveCount(0);
    await expect(parent).toBeVisible();
    await expect(parent.locator("#paused")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(parent).toHaveCount(0);
    assert.deepEqual(errors, []);
    console.log(
      "PASS canonical actual Sheet single/nested Escape, paused native-parent cancellation protection, unlocked close, focus return, zero runtime errors. Component regression only; operational O40 separately tested.",
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
