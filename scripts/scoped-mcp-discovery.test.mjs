import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { test } from "node:test";

test("one stdio process handles two discovery handshakes", async t => {
  const child = spawn(process.execPath, ["scripts/scoped-session-mcp.mjs"], {
    env: { THREADFLO_ENGINEERING_ORIGIN: "http://127.0.0.1:1", THREADFLO_SCOPED_CLIENT_TOKEN: "a".repeat(43) },
    stdio: ["pipe", "pipe", "ignore"],
  });
  const output = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  t.after(() => child.kill());
  const send = value => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...value }) + "\n");
  const call = async (id, method, params) => {
    send({ id, method, params });
    const reply = await output.next();
    assert.equal(reply.done, false);
    const message = JSON.parse(reply.value);
    assert.equal(message.id, id);
    return message;
  };
  assert.equal((await call(1, "tools/list")).error.code, -32002);
  assert.equal((await call(2, "initialize", { protocolVersion: "2025-06-18" })).result.protocolVersion, "2025-06-18");
  assert.equal((await call(3, "tools/list")).error.code, -32002);
  send({ method: "notifications/initialized" });
  const first = (await call(4, "tools/list")).result.tools;
  assert.ok(["read_session", "propose_assessment", "submit_for_founder_approval"].every(name => first.some(tool => tool.name === name)));
  assert.equal((await call(5, "initialize", { protocolVersion: "2025-11-25" })).result.protocolVersion, "2025-11-25");
  send({ method: "notifications/initialized" });
  assert.deepEqual((await call(6, "tools/list")).result.tools, first);
  const approval = await call(7, "tools/call", { name: "approve", arguments: {} });
  assert.equal(approval.error.code, -32601);
  const ended = once(child, "exit");
  child.stdin.end();
  assert.deepEqual(await ended, [0, null]);
});
