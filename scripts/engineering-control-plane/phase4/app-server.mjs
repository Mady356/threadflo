import { spawn } from "node:child_process";
import { lstatSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { codexQuota, includedAllowance } from "./included-allowance.mjs";
import { installedCodex, localEnvironment } from "../codex.mjs";

const disabled = ["shell_tool", "shell_snapshot", "apps", "plugins", "hooks", "goals", "multi_agent", "multi_agent_v2",
  "computer_use", "browser_use", "browser_use_external", "in_app_browser", "skill_search", "skill_mcp_dependency_install"];
const allowedItems = new Set(["userMessage", "agentMessage", "reasoning", "dynamicToolCall", "plan", "contextCompaction"]);

const safeEvent = value => typeof value === "string" && /^[a-zA-Z][a-zA-Z_/.-]{0,75}$/.test(value) ? value : "unrecognized";

export function appServerArgs() {
  return ["app-server", "--listen", "stdio://", "--strict-config", ...disabled.flatMap(name => ["--disable", name]),
    "-c", 'web_search="disabled"', "-c", "mcp_servers={}", "-c", "notify=[]",
    "-c", "project_doc_max_bytes=0", "-c", 'model_provider="openai"'];
}

export async function modelTurn({ directory, prompt, tools = [], handle, outputSchema, onEvent = () => {}, signal, timeout = 180_000, readOnlyReview = false, requireIncluded = false, probeOnly = false }) {
  if (readOnlyReview && tools.length) throw new Error("review_tools_denied");
  if (!localEnvironment.HOME) throw new Error("codex_home_unavailable");
  for (const name of ["AGENTS.md", "AGENTS.override.md"]) {
    const file = lstatSync(join(localEnvironment.HOME, ".codex", name), { throwIfNoEntry: false });
    if (file && (!file.isFile() || file.size)) throw new Error("ambient_codex_instructions");
  }

  const stopping = AbortSignal.any([AbortSignal.timeout(timeout), ...(signal ? [signal] : [])]);
  stopping.throwIfAborted();
  const child = spawn(installedCodex(), appServerArgs(), { cwd: directory, env: localEnvironment,
    detached: true, stdio: ["pipe", "pipe", "ignore"] });
  const lines = createInterface({ input: child.stdout });
  const pending = new Map();
  let rpc = 0;
  let threadId;
  let turnId;
  let usage;
  let answer;
  let bytes = 0;
  let toolCalls = 0;
  let finished = false;
  let failure;
  const allowed = new Set(tools.map(tool => tool.name));
  const closing = new Promise(resolve => child.once("close", resolve));

  let settle;
  const done = new Promise(resolve => { settle = resolve; });
  function finish(error) {
    if (finished) return;
    finished = true;
    failure = error;
    for (const [id, request] of pending) {
      pending.delete(id);
      request.reject(error ?? new Error("model_ended"));
    }
    settle();
  }
  const stop = () => finish(new Error("model_interrupted"));
  stopping.addEventListener("abort", stop, { once: true });
  child.once("error", () => finish(new Error("model_launch_failed")));
  child.once("close", () => finish(new Error("model_transport_closed")));
  child.stdin.on("error", () => finish(new Error("model_transport_closed")));

  function send(payload) { if (!finished) child.stdin.write(JSON.stringify(payload) + "\n"); }
  function call(method, params) {
    if (finished) throw failure ?? new Error("model_ended");
    const id = ++rpc;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      send({ id, method, params });
    });
  }

  async function receive(line) {
    const { method, params, result, error, id } = JSON.parse(line);
    if (id !== undefined && !method) {
      const request = pending.get(id);
      if (!request) return;
      pending.delete(id);
      if (error) request.reject(new Error("model_protocol_rejected"));
      else request.resolve(result);
      return;
    }
    if (id !== undefined && method) {
      if (method !== "item/tool/call" || params.threadId !== threadId || params.turnId !== turnId
          || params.namespace !== null || !allowed.has(params.tool)) {
        onEvent("model.denied", { event: safeEvent(method), boundary: "server_request" });
        send({ id, error: { code: -32601, message: "Tool denied by local policy" } });
        throw new Error("model_tool_denied");
      }
      if (++toolCalls > 32) throw new Error("model_tool_budget");
      const output = await handle(params.tool, params.arguments, stopping);
      onEvent("workspace.tool", { name: params.tool, success: output.success });
      send({ id, result: { success: output.success, contentItems: [{ type: "inputText", text: output.text.slice(0, 24_000) }] } });
      return;
    }
    if (params?.threadId !== threadId) return;
    if (method === "turn/started") turnId = params.turn.id;
    if (["item/started", "item/completed"].includes(method) &&
        (!allowedItems.has(params.item?.type) || (readOnlyReview && params.item?.type === "dynamicToolCall"))) {
      onEvent("model.denied", { event: safeEvent(params.item?.type), boundary: "turn_item" });
      throw new Error("model_tool_denied");
    }
    if (method === "item/completed" && params.turnId === turnId && params.item.type === "agentMessage") answer = params.item.text;
    if (method === "thread/tokenUsage/updated" && params.turnId === turnId) {
      const { inputTokens: input, outputTokens: output } = params.tokenUsage.total;
      if ([input, output].every(value => Number.isSafeInteger(value) && value >= 0)) {
        usage = { input, output };
        if (input + output > 180_000) throw new Error("model_token_budget");
        onEvent("model.usage", usage);
      }
    }
    if (method === "turn/completed" && params.turn.id === turnId) {
      if (params.turn.status !== "completed" || !answer || !usage) throw new Error("model_turn_incomplete");
      finish();
    }
  }

  let queue = Promise.resolve();
  lines.on("line", line => {
    // Bound queued input as well as the processed wire size.
    if (finished) return;
    bytes += Buffer.byteLength(line);
    if (bytes > 4_000_000 || line.length > 300_000) { finish(new Error("model_event_limit")); return; }
    queue = queue.then(() => finished ? undefined : receive(line)).catch(finish);
  });

  try {
    onEvent("model.process", { pid: child.pid });
    await call("initialize", { clientInfo: { name: "threadflo_engineering", title: "Threadflo Engineering", version: "1.0.0" },
      capabilities: { experimentalApi: true } });
    send({ method: "initialized" });
    if (requireIncluded || probeOnly) {
      const account = await call("account/read", { refreshToken: false });
      const limits = account?.account?.type === "chatgpt" ? await call("account/rateLimits/read", {}).catch(() => null) : null;
      const allowance = includedAllowance(account, limits);
      if (probeOnly) {
        const identity = account?.account;
        const plan = typeof identity?.planType === "string" && /^[a-z0-9_]{2,40}$/.test(identity.planType) ? identity.planType : null;
        const quota = codexQuota(limits);
        const quotaPlan = typeof quota?.planType === "string" && /^[a-z0-9_]{2,40}$/.test(quota.planType) ? quota.planType : null;
        return { ...allowance, account: identity?.type === "chatgpt" ? "chatgpt" : identity?.type === "apiKey" ? "api_key" : "unverified",
          plan, quotaPlan, usageWindowReported: Boolean(quota?.primary),
          creditStatusReported: typeof quota?.credits?.hasCredits === "boolean",
          overflowConfirmedOff: process.env.THREADFLO_ENGINEERING_INCLUDED_ONLY === "1" };
      }
      if (process.env.THREADFLO_ENGINEERING_INCLUDED_ONLY !== "1" || allowance.state !== "included")
        throw new Error("included_allowance_unavailable");
      onEvent("model.allowance", allowance);
    }
    const started = await call("thread/start", { cwd: directory, runtimeWorkspaceRoots: [directory], environments: [],
      approvalPolicy: "never", sandbox: "read-only", ephemeral: true, dynamicTools: tools.map(tool => ({ type: "function", ...tool })) });
    if (!started?.thread?.id) throw new Error("model_protocol_rejected");
    threadId = started.thread.id;
    onEvent("model.session", {});
    const turn = await call("turn/start", { threadId, input: [{ type: "text", text: prompt }], environments: [],
      ...(outputSchema ? { outputSchema } : {}) });
    turnId ??= turn?.turn?.id;
    await done;
    if (failure) throw failure;
    return { answer, usage, toolCalls };
  } finally {
    stopping.removeEventListener("abort", stop);
    lines.close();
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      try { process.kill(-child.pid, "SIGKILL"); } catch (error) { if (error.code !== "ESRCH") throw error; }
    }
    await closing;
  }
}
