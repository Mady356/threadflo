import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";

const action = process.argv[2] || "status";
const port = process.argv[3] || "3001";
const label = `com.satvaseekr.devserver.${port}`;
const plistPath = resolve(homedir(), "Library", "LaunchAgents", `${label}.plist`);
const guiDomain = `gui/${process.getuid()}/${label}`;
const repoRoot = process.cwd();
const outLog = `/private/tmp/satvaseekr-launchd-${port}.log`;
const errLog = `/private/tmp/satvaseekr-launchd-${port}.err.log`;

function command(name, args, options = {}) {
  return execFileSync(name, args, {
    encoding: "utf8",
    stdio: options.stdio || "pipe",
  });
}

function xml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\"", "&quot;")
    .replaceAll("'", "&apos;");
}

function npmPath() {
  try {
    return command("which", ["npm"]).trim();
  } catch {
    return "/opt/homebrew/bin/npm";
  }
}

function plist() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${xml(label)}</string>
  <key>WorkingDirectory</key>
  <string>${xml(repoRoot)}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xml(npmPath())}</string>
    <string>run</string>
    <string>dev:keepalive</string>
    <string>--</string>
    <string>${xml(port)}</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
    <key>PORT</key>
    <string>${xml(port)}</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${xml(outLog)}</string>
  <key>StandardErrorPath</key>
  <string>${xml(errLog)}</string>
</dict>
</plist>
`;
}

function install() {
  mkdirSync(dirname(plistPath), { recursive: true });
  writeFileSync(plistPath, plist());
  console.log(`[satvaseekr] installed ${plistPath}`);
}

function stop() {
  try {
    command("launchctl", ["bootout", `gui/${process.getuid()}`, plistPath], { stdio: "pipe" });
    console.log(`[satvaseekr] stopped ${label}`);
  } catch {
    console.log(`[satvaseekr] ${label} was not loaded`);
  }
}

function start() {
  if (!existsSync(plistPath)) install();
  stop();
  command("launchctl", ["bootstrap", `gui/${process.getuid()}`, plistPath], { stdio: "pipe" });
  command("launchctl", ["kickstart", "-k", guiDomain], { stdio: "pipe" });
  console.log(`[satvaseekr] started ${label}`);
  console.log(`[satvaseekr] logs: ${outLog} and ${errLog}`);
}

function status() {
  try {
    const output = command("launchctl", ["print", guiDomain]);
    const state = output.match(/state = ([^\n]+)/)?.[1]?.trim() || "loaded";
    console.log(`[satvaseekr] ${label}: ${state}`);
  } catch {
    console.log(`[satvaseekr] ${label}: not loaded`);
  }
}

switch (action) {
  case "install":
    install();
    break;
  case "start":
    start();
    break;
  case "stop":
    stop();
    break;
  case "restart":
    start();
    break;
  case "status":
    status();
    break;
  default:
    console.log("Usage: npm run dev:service -- <install|start|stop|restart|status> [port]");
    process.exitCode = 1;
}
