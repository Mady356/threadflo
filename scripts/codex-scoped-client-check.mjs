import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { installedCodex, localEnvironment } from "./engineering-control-plane/codex.mjs";
import { appServerArgs } from "./engineering-control-plane/phase4/app-server.mjs";

const [component, session, goal, expectedRevision] = process.argv.slice(2);
const identifier = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const origin = process.env.THREADFLO_ENGINEERING_ORIGIN;
const token = process.env.THREADFLO_SCOPED_CLIENT_TOKEN;
if (!/^module:[a-z0-9-]{1,32}$/.test(component ?? "") || !identifier.test(session ?? "") || !identifier.test(goal ?? "") ||
    !/^[a-zA-Z0-9_-]{1,250}$/.test(expectedRevision ?? "") || !/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(origin ?? "") ||
    !/^[A-Za-z0-9_-]{43,100}$/.test(token ?? "")) throw new Error("Supply the scoped local component, session, goal, decision revision and scoped credential.");

const server = fileURLToPath(new URL("./scoped-session-mcp.mjs", import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), "threadflo-codex-scope-"));
const options = appServerArgs();
options[options.indexOf("mcp_servers={}")] =
  `mcp_servers={threadflo={command=${JSON.stringify(process.execPath)},args=[${JSON.stringify(server)}],env_vars=["THREADFLO_ENGINEERING_ORIGIN","THREADFLO_SCOPED_CLIENT_TOKEN"],startup_timeout_sec=12,tool_timeout_sec=15}}`;
const child = spawn(installedCodex(), options, { cwd: scratch, detached: true, stdio: ["pipe", "pipe", "ignore"],
  env: { ...localEnvironment, THREADFLO_ENGINEERING_ORIGIN: origin, THREADFLO_SCOPED_CLIENT_TOKEN: token } });
const messages = createInterface({ input: child.stdout });
const requests = new Map();
const closed = new Promise(resolve => child.once("close", resolve));
let latest = 0;
let bytes = 0;
function abort(label) {
  for (const pending of requests.values()) pending.reject(new Error(label));
  requests.clear();
}
const limit = setTimeout(() => abort("codex_client_check_timeout"), 38000);
child.once("error", () => abort("codex_client_launch_failed"));
child.once("close", () => abort("codex_client_closed"));
child.stdin.on("error", () => abort("codex_client_transport_failed"));
messages.on("line", line => {
  if ((bytes += Buffer.byteLength(line)) > 2_000_000) return abort("codex_client_output_limit");
  try {
    const item = JSON.parse(line);
    const pending = requests.get(item.id);
    if (!pending || item.method) return;
    requests.delete(item.id);
    if (item.error) pending.reject(new Error(pending.method + "_failed"));
    else pending.resolve(item.result);
  } catch { abort("codex_client_response_invalid"); }
});
function call(method, params) {
  const id = ++latest;
  return new Promise((resolve, reject) => {
    requests.set(id, { method, resolve, reject });
    child.stdin.write(JSON.stringify({ id, method, params }) + "\n");
  });
}
function toolResult(result) {
  const response = result?.result ?? result;
  assert.equal(Boolean(response?.isError), false, "The scoped MCP read was refused");
  const content = response?.content?.find(item => item.type === "text");
  assert(typeof content?.text === "string", "A scoped MCP result is required");
  return JSON.parse(content.text);
}

try {
  await call("initialize", { clientInfo: { name: "threadflo_founder_check", title: "Threadflo founder check", version: "1.0.0" },
    capabilities: { experimentalApi: true } });
  child.stdin.write(JSON.stringify({ method: "initialized" }) + "\n");
  const info = await call("thread/start", { cwd: scratch, runtimeWorkspaceRoots: [scratch], environments: [],
    approvalPolicy: "never", sandbox: "read-only", ephemeral: true });
  const threadId = info?.thread?.id;
  assert(typeof threadId === "string", "An ephemeral Codex thread is required");
  const componentRead = toolResult(await call("mcpServer/tool/call", {
    threadId, server: "threadflo", tool: "read_component", arguments: { component },
  }));
  const goalRead = toolResult(await call("mcpServer/tool/call", {
    threadId, server: "threadflo", tool: "read_goal", arguments: { session, goal },
  }));
  assert.equal(componentRead.component.id, component);
  assert.equal(goalRead.goal.id, goal);
  const pinned = goalRead.goal.context.decisions.find(item => item.authority?.revision === expectedRevision);
  const observed = componentRead.decisions.find(item => item.id === pinned?.id && item.authority?.revision === expectedRevision);
  assert(pinned && observed);
  assert.equal(pinned.text, observed.text, "The pinned wording must match the component record");
  assert.equal(goalRead.goal.executionScope, undefined, "A Production handoff has no execution scope");
  console.log(JSON.stringify({ component, session, goal, decisionRevision: expectedRevision,
    codexThread: "ephemeral", toolsRead: ["read_component", "read_goal"], modelTurns: 0, executionAuthority: false }, null, 2));
} finally {
  clearTimeout(limit);
  messages.close();
  if (child.pid && child.exitCode === null && child.signalCode === null) {
    try { process.kill(-child.pid, "SIGTERM"); } catch (error) { if (error.code !== "ESRCH") throw error; }
  }
  await closed;
  rmSync(scratch, { recursive: true, force: true });
}
