const {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  Tray,
  nativeImage,
  shell,
} = require("electron");
const { spawn } = require("node:child_process");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const readline = require("node:readline");
const { validateRequest, allowedExternalLink } = require("./policy.cjs");
let window,
  tray,
  engine,
  quitting = false,
  serial = 0;
const pending = new Map();
const page = pathToFileURL(path.join(__dirname, "dist/index.html")).href;
const started = performance.now();
// Test profiles are accepted only by the development executable, never by IPC.
app.setPath(
  "userData",
  !app.isPackaged && process.env.THREADFLO_BRIDGE_TEST_PROFILE
    ? path.resolve(process.env.THREADFLO_BRIDGE_TEST_PROFILE)
    : path.join(app.getPath("appData"), "in.threadflo.bridge"),
);
function startEngine() {
  const binary = app.isPackaged
    ? path.join(process.resourcesPath, "engine/threadflo-bridge.exe")
    : path.resolve(
        __dirname,
        "../bridge-agent/src-tauri/target/debug/threadflo-bridge" +
          (process.platform === "win32" ? ".exe" : ""),
      );
  // Fixed executable and arguments. No renderer-controlled executable, path or shell.
  engine = spawn(binary, ["--desktop-engine", app.getPath("userData")], {
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
    shell: false,
  });
  readline.createInterface({ input: engine.stdout }).on("line", (line) => {
    if (line.length > 2_500_000) return;
    try {
      const reply = JSON.parse(line),
        waiter = pending.get(reply.id);
      if (!waiter) return;
      clearTimeout(waiter.timer);
      pending.delete(reply.id);
      reply.error
        ? waiter.reject(Error(reply.error))
        : waiter.resolve(reply.result);
    } catch {
      /* Ignore non-protocol output; never evaluate it. */
    }
  });
  const stopped = () => {
    for (const waiter of pending.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(Error("Background engine unavailable. Restart Bridge."));
    }
    pending.clear();
    engine = null;
  };
  engine.on("error", stopped);
  engine.on("exit", stopped);
  engine.stderr.on("data", () => {}); // Native logs remain in the local engine log directory.
}
function request(method, input) {
  validateRequest(method, input);
  if (!engine?.stdin.writable)
    return Promise.reject(
      Error(
        "Native engine is not installed or running. Build the Rust engine first.",
      ),
    );
  if (pending.size >= 16)
    return Promise.reject(Error("Bridge is busy. Try again shortly."));
  return new Promise((resolve, reject) => {
    const id = ++serial;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(
        Error(
          "Bridge operation timed out; its outcome may be uncertain. Refresh before retrying.",
        ),
      );
    }, 45000);
    pending.set(id, { resolve, reject, timer });
    engine.stdin.write(JSON.stringify({ id, method, input }) + "\n");
  });
}
function show() {
  window?.show();
  window?.focus();
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", show);
  app.whenReady().then(() => {
    startEngine();
    window = new BrowserWindow({
      width: 1080,
      height: 760,
      minWidth: 820,
      minHeight: 600,
      show: false,
      title: "Threadflo Bridge",
      backgroundColor: "#fafaf8",
      webPreferences: {
        preload: path.join(__dirname, "preload.cjs"),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true,
      },
    });
    window.webContents.setWindowOpenHandler(({ url }) => {
      void request("status", {})
        .then((status) => {
          if (window && !window.isDestroyed() && window.webContents.getURL() === page && allowedExternalLink(url, status && status.server))
            return shell.openExternal(url);
        })
        .catch(() => {});
      return { action: "deny" };
    });
    window.webContents.on("will-navigate", (event, url) => {
      if (url !== page) event.preventDefault();
    });
    window.webContents.session.setPermissionRequestHandler(
      (_web, _permission, callback) => callback(false),
    );
    ipcMain.handle("bridge:request", async (event, method, input) => {
      if (
        event.sender !== window.webContents ||
        event.senderFrame !== window.webContents.mainFrame ||
        event.senderFrame.url !== page
      )
        throw Error("Untrusted renderer");
      const result = await request(method, input);
      return method === "status"
        ? { ...result, desktopVersion: app.getVersion() }
        : result;
    });
    window.once("ready-to-show", () => {
      console.info(
        JSON.stringify({
          metric: "desktop_window_ready_ms",
          value: Math.round(performance.now() - started),
        }),
      );
      if (!process.argv.includes("--background")) show();
    });
    window.on("close", (event) => {
      if (!quitting) {
        event.preventDefault();
        window.hide();
      }
    });
    Menu.setApplicationMenu(null);
    const icon = nativeImage.createFromPath(
      path.join(__dirname, "dist/icon.png"),
    );
    tray = new Tray(icon.resize({ width: 20, height: 20 }));
    tray.setToolTip("Threadflo Bridge");
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: "Open Threadflo Bridge", click: show },
        {
          label: "Launch at Windows login",
          type: "checkbox",
          checked: app.getLoginItemSettings().openAtLogin,
          enabled: process.platform === "win32",
          click: (item) =>
            app.setLoginItemSettings({
              openAtLogin: item.checked,
              args: ["--background"],
            }),
        },
        { type: "separator" },
        {
          label: "Quit Bridge",
          click: () => {
            quitting = true;
            app.quit();
          },
        },
      ]),
    );
    tray.on("double-click", show);
    window.loadFile(path.join(__dirname, "dist/index.html"));
    void require("./updates.cjs")
      .installUpdates(
        app,
        () => window,
        request,
        () => {
          quitting = true;
        },
      )
      .catch(() => {});
  });
  app.on("window-all-closed", () => {});
  app.on("before-quit", () => {
    quitting = true;
    engine?.stdin.end();
    engine?.kill();
  });
}
