const fs = require("node:fs");
const path = require("node:path");
// Windows only reports the login item as on when it is asked about the same
// arguments it was saved with, so every read and write uses this list.
const args = ["--background"];
const marker = (app) => path.join(app.getPath("userData"), "startup-default.json");

function startupState(app, platform = process.platform) {
  const available = platform === "win32" && app.isPackaged;
  return {
    available,
    enabled: available && app.getLoginItemSettings({ args }).openAtLogin === true,
  };
}
function setStartup(app, enabled, platform = process.platform) {
  if (typeof enabled !== "boolean") throw Error("Invalid startup choice");
  if (!startupState(app, platform).available)
    throw Error("Starting with Windows needs the installed Bridge app.");
  app.setLoginItemSettings({ openAtLogin: enabled, args });
  // Any explicit choice counts as decided, so the default never overrides it.
  fs.writeFileSync(marker(app), JSON.stringify({ decided: true }));
  return startupState(app, platform);
}
// A shop computer that restarts overnight must print the next morning. Switch
// this on once, after pairing, and never again if someone turns it off.
function applyStartupDefault(app, platform = process.platform) {
  if (!startupState(app, platform).available || fs.existsSync(marker(app))) return false;
  setStartup(app, true, platform);
  return true;
}
module.exports = { startupState, setStartup, applyStartupDefault };
