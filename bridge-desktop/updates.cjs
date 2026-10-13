const { autoUpdater } = require("electron-updater");
const { dialog } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
// Development builds never download or install executable updates. Production
// builds require a signing publisher baked into their immutable package policy.
async function installUpdates(app, getWindow, request, quit) {
  let policy;
  try {
    policy = JSON.parse(
      fs.readFileSync(path.join(__dirname, "dist/release-policy.json"), "utf8"),
    );
  } catch {
    return;
  }
  if (
    !app.isPackaged ||
    process.platform !== "win32" ||
    !policy.signed ||
    !policy.publisher
  )
    return;
  // Refuse a development/incorrectly packaged feed: the library otherwise
  // permits missing publisher metadata and skips Authenticode verification.
  let configured;
  try {
    configured = (await autoUpdater.configOnDisk.value).publisherName;
  } catch {
    return;
  }
  const publishers = Array.isArray(configured) ? configured : [configured];
  if (publishers.length !== 1 || publishers[0] !== policy.publisher) return;
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.allowDowngrade = false;
  autoUpdater.setFeedURL({
    provider: "generic",
    url: "https://updates.threadflo.in/bridge/electron/",
    useMultipleRangeRequest: false,
  });
  autoUpdater.on("error", () => {}); // Never degrade local work on update failure.
  autoUpdater.on("update-available", async () => {
    const answer = await dialog.showMessageBox(getWindow(), {
      type: "info",
      message: "A signed Threadflo Bridge update is available.",
      buttons: ["Later", "Download update"],
      defaultId: 0,
      cancelId: 0,
    });
    if (answer.response === 1)
      await autoUpdater.downloadUpdate().catch(() => {});
  });
  autoUpdater.on("update-downloaded", async () => {
    const answer = await dialog.showMessageBox(getWindow(), {
      type: "info",
      message: "Update downloaded. Restart Bridge when the queue is idle?",
      buttons: ["Later", "Restart now"],
      defaultId: 0,
      cancelId: 0,
    });
    if (answer.response !== 1) return;
    const status = await request("status", {}).catch(() => null);
    if (
      !status ||
      status.pendingJobs ||
      status.pendingReports ||
      status.printing
    )
      return;
    quit();
    autoUpdater.quitAndInstall(false, true);
  });
  const timer = setInterval(
    () => void autoUpdater.checkForUpdates().catch(() => {}),
    6 * 60 * 60 * 1000,
  );
  timer.unref();
  void autoUpdater.checkForUpdates().catch(() => {});
}
module.exports = { installUpdates };
