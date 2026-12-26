const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { startupState, setStartup, applyStartupDefault } = require("../startup.cjs");
const { restartPolicy } = require("../restart.cjs");

function fakeApp(isPackaged = true) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-startup-"));
  let saved = { openAtLogin: false, args: [] };
  return {
    isPackaged,
    getPath: () => dir,
    // Windows compares arguments: asking without them reports "off".
    getLoginItemSettings: ({ args = [] } = {}) => ({
      openAtLogin: saved.openAtLogin && JSON.stringify(args) === JSON.stringify(saved.args),
    }),
    setLoginItemSettings: (next) => { saved = next; },
  };
}
test("Bridge starts with Windows once paired, and a later choice to turn it off is kept", () => {
  const app = fakeApp();
  assert.deepEqual(startupState(app, "win32"), { available: true, enabled: false });
  assert.equal(applyStartupDefault(app, "win32"), true);
  assert.equal(startupState(app, "win32").enabled, true);
  assert.equal(setStartup(app, false, "win32").enabled, false);
  assert.equal(applyStartupDefault(app, "win32"), false);
  assert.equal(startupState(app, "win32").enabled, false);
});
test("a choice made before the default runs is respected", () => {
  const app = fakeApp();
  setStartup(app, false, "win32");
  assert.equal(applyStartupDefault(app, "win32"), false);
  assert.equal(startupState(app, "win32").enabled, false);
});
test("development builds and other systems never change login items", () => {
  for (const [app, platform] of [[fakeApp(false), "win32"], [fakeApp(), "darwin"]]) {
    assert.equal(applyStartupDefault(app, platform), false);
    assert.throws(() => setStartup(app, true, platform));
  }
  assert.throws(() => setStartup(fakeApp(), "yes", "win32"));
});
test("a stopped engine restarts quickly, backs off, and recovers after a steady minute", () => {
  let clock = 1000;
  const policy = restartPolicy(() => clock);
  policy.started();
  assert.deepEqual([1, 2, 3, 4, 5].map(() => policy.nextDelay()), [1000, 5000, 15000, 60000, 60000]);
  policy.started();
  clock += 60000;
  assert.equal(policy.nextDelay(), 1000);
});
