import { spawn } from "node:child_process";
import { accessSync, constants, lstatSync } from "node:fs";
import { dirname, join } from "node:path";
import { agentId } from "./contract.mjs";

export const localEnvironment = Object.fromEntries(
  ["HOME", "LANG", "LC_ALL", "TMPDIR"].filter(key => process.env[key]).map(key => [key, process.env[key]]),
);
localEnvironment.PATH = [dirname(process.execPath), "/usr/local/bin", "/opt/homebrew/bin", "/usr/bin", "/bin"].join(":");

export function installedCodex() {
  const candidates = [
    "/Applications/Codex.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex",
    ...localEnvironment.PATH.split(":").map(directory => join(directory, "codex")),
  ];
  for (const candidate of candidates) {
    try { accessSync(candidate, constants.X_OK); return candidate; } catch { /* Try the next standard install path. */ }
  }
  throw new Error("Install and authenticate the local Codex CLI");
}

export function codexArgs(directory, schema, thread) {
  if (thread && !agentId.test(thread)) throw new Error("Invalid saved Codex session ID");
  return [
    "--no-daemon", "--strict-config", "--disable", "shell_tool", "--disable", "apps", "--disable", "goals",
    "--disable", "plugins", "--disable", "skill_search", "--disable", "skill_mcp_dependency_install",
    "-c", 'web_search="disabled"', "-c", "mcp_servers={}", "-c", "project_doc_max_bytes=0",
    "--ask-for-approval", "never", "--sandbox", "read-only", "--cd", directory,
    "exec", ...(thread ? ["resume"] : []),
    "--ignore-user-config", "--skip-git-repo-check", "--json", "--output-schema", schema,
    ...(thread ? [thread] : []), "-",
  ];
}

function startCodex({ directory, schema, thread }) {
  if (!localEnvironment.HOME) throw new Error("codex_home_unavailable");
  // Codex can load user-level instructions independently of project configuration.
  for (const name of ["AGENTS.md", "AGENTS.override.md"]) {
    const file = lstatSync(join(localEnvironment.HOME, ".codex", name), { throwIfNoEntry: false });
    if (file && (!file.isFile() || file.size > 0)) throw new Error("ambient_codex_instructions");
  }
  return spawn(installedCodex(), codexArgs(directory, schema, thread), {
    cwd: directory, env: localEnvironment, detached: true, stdio: ["pipe", "pipe", "ignore"],
  });
}

export function codexTurn({ directory, schema, thread, prompt, timeout, poll, progress }, start = startCodex) {
  const child = start({ directory, schema, thread });
  return new Promise((resolve, reject) => {
    let wire = "";
    let size = 0;
    let finalText;
    let actualThread;
    let usage;
    let reason;
    let forceKill;
    let finished = false;

    function terminate(result) {
      if (reason) return;
      reason = result;
      if (!finished && child.pid && child.exitCode === null && child.signalCode === null) {
        try { process.kill(-child.pid, "SIGTERM"); } catch (error) { if (error.code !== "ESRCH") throw error; }
        forceKill = setTimeout(() => {
          try { process.kill(-child.pid, "SIGKILL"); } catch (error) {
            if (error.code !== "ESRCH") reason = "process_control_failed";
          }
        }, 1_500);
      }
    }

    function receive(raw) {
      if (!raw.trim() || reason) return;
      const event = JSON.parse(raw);
      if (event.type === "thread.started") {
        if (!agentId.test(event.thread_id) || (thread && event.thread_id !== thread) || actualThread) throw new Error("Invalid Codex session event");
        actualThread = event.thread_id;
        progress("thread.started", { thread: actualThread });
      } else if (event.type === "turn.started") {
        progress("turn.started");
      } else if (event.type?.startsWith("item.")) {
        const type = event.item?.type;
        if (!["agent_message", "reasoning", "todo_list"].includes(type)) {
          terminate("unexpected_tool_event");
          return;
        }
        if (type === "agent_message" && event.type === "item.completed") {
          finalText = event.item.text;
          progress("proposal.received");
        }
      } else if (event.type === "turn.completed") {
        const { input_tokens: input, output_tokens: output } = event.usage ?? {};
        if (![input, output].every(value => Number.isSafeInteger(value) && value >= 0) || !Number.isSafeInteger(input + output)) {
          terminate("usage_unavailable");
          return;
        }
        usage = input + output;
        progress("turn.completed", { input, output });
      } else if (event.type === "turn.failed" || event.type === "error") {
        terminate("codex_turn_failed");
      } else {
        terminate("unexpected_protocol_event");
      }
    }

    const timer = setTimeout(() => terminate("turn_timed_out"), timeout);
    const tick = setInterval(() => {
      try {
        const action = poll();
        if (action) terminate(action);
      } catch { terminate("ownership_lost"); }
    }, 200);
    child.once("spawn", () => {
      // Persist the child owner before delivering any prompt to the waiting process.
      try { progress("process.started", { pid: child.pid }); child.stdin.end(prompt); }
      catch { terminate("ownership_lost"); }
    });
    child.stdin.on("error", () => terminate("transport_failed"));
    child.stdout.setEncoding("utf8").on("data", chunk => {
      size += Buffer.byteLength(chunk);
      if (size > 262_144) { terminate("event_limit"); return; }
      if (reason) return;
      try {
        wire += chunk;
        const lines = wire.split("\n");
        wire = lines.pop();
        for (const line of lines) receive(line);
      } catch { terminate("invalid_event_stream"); }
    });
    child.once("error", () => { reason ??= "codex_launch_failed"; });
    child.once("close", code => {
      finished = true;
      clearTimeout(timer);
      if (forceKill) {
        clearTimeout(forceKill);
        // The CLI can close its pipes before children in the same group exit.
        try { process.kill(-child.pid, "SIGKILL"); } catch (error) {
          if (error.code !== "ESRCH") reason = "process_control_failed";
        }
      }
      clearInterval(tick);
      if (!reason && wire.trim()) {
        try { receive(wire); } catch { reason = "invalid_event_stream"; }
      }
      if (reason || code !== 0 || !actualThread || !finalText || usage === undefined) {
        reject(new Error(reason ?? "codex_incomplete"));
      } else {
        resolve({ finalText, usage });
      }
    });
  });
}
