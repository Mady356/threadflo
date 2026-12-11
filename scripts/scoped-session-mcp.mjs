import { createInterface } from "node:readline";
import { callTool, initialization, scopedTools, toolList } from "../lib/living-map/scoped-mcp.mjs";

const origin = process.env.THREADFLO_ENGINEERING_ORIGIN;
const token = process.env.THREADFLO_SCOPED_CLIENT_TOKEN;
if (!/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(origin ?? "") || !/^[A-Za-z0-9_-]{43,100}$/.test(token ?? "")) {
  process.stderr.write("Set the local engineering origin and a scoped client token.\n");
  process.exit(1);
}
const url = origin + "/api/internal/living-map/sessions";
const request = async (search, body) => {
  const result = await fetch(url + (search ? "?" + new URLSearchParams(search) : ""), {
    method: body ? "POST" : "GET", redirect: "error", signal: AbortSignal.timeout(12000),
    headers: { authorization: "Bearer " + token, ...(body && { "content-type": "application/json" }) },
    ...(body && { body: JSON.stringify(body) }),
  });
  const value = await result.json();
  if (!result.ok) throw new Error(typeof value.error === "string" ? value.error : "request_failed");
  return value;
};
const tools = scopedTools(request);
const lineReader = createInterface({ input: process.stdin, crlfDelay: Infinity });
let state = "new";
for await (const line of lineReader) {
  let message;
  const send = value => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: message?.id ?? null, ...value }) + "\n");
  try { message = JSON.parse(line); }
  catch { send({ error: { code: -32700, message: "Invalid JSON" } }); continue; }
  if (line.length > 12000 || message?.jsonrpc !== "2.0" || typeof message.method !== "string" ||
      (Object.hasOwn(message, "id") && !["string", "number"].includes(typeof message.id))) {
    send({ error: { code: -32600, message: "Invalid request" } });
    continue;
  }
  if (!Object.hasOwn(message, "id")) {
    if (message.method === "notifications/initialized" && state === "initializing") state = "ready";
    continue;
  }
  if (message.method === "initialize") {
    if (state === "new") state = "initializing";
    // A tunnel can discover tools again using the same child. Keep the
    // authorization and initialized state attached to that transport.
    send({ result: initialization(message.params) });
  } else if (message.method === "ping") send({ result: {} });
  else if (state !== "ready") send({ error: { code: -32002, message: "Initialize first" } });
  else if (message.method === "tools/list") send({ result: { tools: toolList(tools) } });
  else if (message.method === "tools/call" && Object.hasOwn(tools, message.params?.name)) {
    send({ result: await callTool(tools, message.params.name, message.params.arguments) });
  } else send({ error: { code: -32601, message: "Method or tool unavailable" } });
}
