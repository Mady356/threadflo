// What the window says when something is wrong, and the start-with-Windows switch.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const path = require("node:path");
const os = require("node:os");
const { pathToFileURL } = require("node:url");

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1040, height: 680 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => {
    window.state = { online: true, lastError: undefined, engine: true, printer: true, checkFirst: false, startup: true };
    window.threadfloBridge = {
      status: async () => {
        if (!window.state.engine) throw Error("Bridge stopped and is starting again. Try again in a moment.");
        return { paired: true, online: window.state.online, lastError: window.state.lastError, version: "0.5.2", businessName: "Fixture Textiles", deviceName: "Windows counter", printers: [] };
      },
      startup: async (enabled) => {
        if (enabled !== undefined) window.state.startup = enabled;
        return { available: true, enabled: window.state.startup };
      },
      workspace: async () => {
        if (!window.state.online) throw Error("offline");
        return {
          printers: [{ id: "p", name: "Labels counter", systemName: "ZDesigner ZD421", purpose: "labels", purposeLabel: "Barcode / label printer", online: window.state.printer, statusLabel: window.state.printer ? "Connected" : "Out of paper", statusDetail: window.state.printer ? null : "Out of paper" }],
          jobs: [],
          connections: [{ id: "t", provider: "tally", config: { company: "Fixture Textiles" }, status: "connected", statusLabel: "Connected", setupComplete: true, syncEnabled: true, checkFirst: window.state.checkFirst }],
        };
      },
      tallyReview: async () => ({}),
    };
  });
  const shot = async (id) => {
    await page.mouse.move(0, 0);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ animations: "disabled", path: path.join(process.env.BRIDGE_SCREENSHOT_DIR || os.tmpdir(), `health-${id}.png`) });
  };
  const button = (name) => page.getByRole("button", { name, exact: typeof name === "string" });
  const open = async (state) => {
    await page.goto(pathToFileURL(path.join(__dirname, "../dist/index.html")).href);
    await page.getByRole("heading", { name: "Printers & Queue" }).waitFor();
    await button(/^Labels counter/).waitFor();
    await page.evaluate((next) => Object.assign(window.state, next), state);
  };
  const notices = page.locator(".bd-notice");
  const footer = page.locator(".bd-side footer");
  try {
    await open({});
    assert.equal(await notices.count(), 0, "a healthy window shows no warning");
    await footer.getByText("Bridge connected", { exact: true }).waitFor();

    await open({ printer: false });
    await page.getByText("Labels counter is not ready", { exact: true }).waitFor({ timeout: 15000 });
    assert.match(await notices.innerText(), /Out of paper\. Check that it is switched on/);
    await shot("printer");

    await open({ online: false, lastError: "No internet" });
    await page.getByText("Bridge can’t reach Threadflo", { exact: true }).waitFor({ timeout: 15000 });
    await footer.getByText("Bridge offline", { exact: true }).waitFor();
    assert.equal(await notices.count(), 1);
    await page.getByText("Not known").waitFor();
    assert.equal(await page.getByText("Could not refresh workspace data.").count(), 0, "one cause, one message");
    await shot("offline");

    await open({ online: false, lastError: "Bridge needs to be paired again" });
    await page.getByText("This computer needs to be paired again", { exact: true }).waitFor({ timeout: 15000 });

    await open({ engine: false });
    await page.getByText("Bridge stopped and is starting again", { exact: true }).waitFor({ timeout: 15000 });
    await footer.getByText("Bridge not responding", { exact: true }).waitFor();
    await shot("stopped");
    await page.evaluate(() => { window.state.engine = true; });
    await footer.getByText("Bridge connected", { exact: true }).waitFor({ timeout: 15000 });
    assert.equal(await notices.count(), 0, "the warning clears by itself");

    await button("Bridge settings").click();
    const startup = button(/^Start with Windows/);
    await startup.waitFor();
    await shot("settings");
    await startup.click();
    await page.getByText("Off · Turn on").waitFor();
    assert.equal(await page.evaluate(() => window.state.startup), false);
    await startup.click();
    await page.getByText("On · Turn off").waitFor();

    await open({ checkFirst: true });
    await button("ERP Connections").click();
    await page.getByText("Checking first").waitFor({ timeout: 15000 });
    await button(/^TallyPrime/).click();
    await page.getByText("Entries wait until they are sent from Threadflo", { exact: true }).waitFor();
    await shot("check-first");
    assert.deepEqual(errors, []);
    console.log("Desktop health fixtures passed: printer off, offline, pair again, engine stopped and recovered, start with Windows, checking first.");
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
