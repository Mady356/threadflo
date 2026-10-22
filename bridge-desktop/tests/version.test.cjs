const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("desktop, installer and native engine use one Bridge version", () => {
  const root = path.resolve(__dirname, "../..");
  const desktop = JSON.parse(fs.readFileSync(path.join(root, "bridge-desktop/package.json"), "utf8")).version;
  const tauri = JSON.parse(fs.readFileSync(path.join(root, "bridge-agent/src-tauri/tauri.conf.json"), "utf8")).version;
  const cargo = /^version\s*=\s*"([^"]+)"/m.exec(fs.readFileSync(path.join(root, "bridge-agent/src-tauri/Cargo.toml"), "utf8"))?.[1];
  assert.equal(desktop, "0.3.0");
  assert.equal(tauri, desktop);
  assert.equal(cargo, desktop);
});
