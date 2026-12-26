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
const { startupState, setStartup, applyStartupDefault } = require("./startup.cjs");
const { restartPolicy } = require("./restart.cjs");
let window,
  tray,
  engine,
  quitting = false,
  serial = 0;
const pending = new Map();
const restarts = restartPolicy();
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
  const child = spawn(binary, ["--desktop-engine", app.getPath("userData")], {
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
    shell: false,
  });
  engine = child;
  restarts.started();
  readline.createInterface({ input: child.stdout }).on("line", (line) => {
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
    // "error" and "exit" can both arrive for one process; act once.
    if (engine !== child) return;
    for (const waiter of pending.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(Error("Bridge stopped and is starting again. Try again in a moment."));
    }
    pending.clear();
    engine = null;
    // Same recovery as reopening Bridge: the engine reads its own journal and
    // never resends work whose outcome is uncertain.
    if (!quitting)
      setTimeout(() => {
        if (!quitting && !engine) startEngine();
      }, restarts.nextDelay());
  };
  child.on("error", stopped);
  child.on("exit", stopped);
  child.stdin.on("error", () => {}); // A write racing the exit is reported by stopped().
  child.stderr.on("data", () => {}); // Native logs remain in the local engine log directory.
}
function request(method, input) {
  validateRequest(method, input);
  if (!engine?.stdin.writable)
    return Promise.reject(
      Error(
        "Bridge stopped and is starting again. Try again in a moment.",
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
function drawTray() {
  const startup = startupState(app);
  tray?.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Open Threadflo Bridge", click: show },
      {
        label: "Start with Windows",
        type: "checkbox",
        checked: startup.enabled,
        enabled: startup.available,
        click: (item) => {
          setStartup(app, item.checked);
          drawTray();
        },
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
    const trusted = (event) => {
      if (
        event.sender !== window.webContents ||
        event.senderFrame !== window.webContents.mainFrame ||
        event.senderFrame.url !== page
      )
        throw Error("Untrusted renderer");
    };
    ipcMain.handle("bridge:startup", (event, enabled) => {
      trusted(event);
      if (enabled === undefined) return startupState(app);
      const state = setStartup(app, enabled);
      drawTray();
      return state;
    });
    ipcMain.handle("bridge:request", async (event, method, input) => {
      trusted(event);
      const result = await request(method, input);
      if (method === "status" && result?.paired) {
        try {
          if (applyStartupDefault(app)) drawTray();
        } catch {
          /* Windows refused the login item; Settings still shows it as off. */
        }
      }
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
    drawTray();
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
