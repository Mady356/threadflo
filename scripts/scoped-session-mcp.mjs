import { createInterface } from "node:readline";
import { initialization, scopedServer } from "../lib/living-map/scoped-mcp.mjs";

const origin = process.env.THREADFLO_ENGINEERING_ORIGIN;
const token = process.env.THREADFLO_SCOPED_CLIENT_TOKEN;
const discussion = process.env.THREADFLO_DISCUSSION_SESSION;
const mode = process.env.THREADFLO_DISCUSSION_MODE;
if ((discussion !== undefined || mode !== undefined) &&
    (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(discussion ?? "") ||
     !["read", "capture"].includes(mode ?? "read"))) {
  process.stderr.write("Set a discussion session UUID v4 and use read or capture mode.\n");
  process.exit(1);
}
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
const { tools, catalog, call } = scopedServer(request, { discussion, mode });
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
    // A tunnel can refresh discovery over an already initialized stdio process.
    if (state === "new") state = "initializing";
    send({ result: initialization(message.params) });
  } else if (message.method === "ping") send({ result: {} });
  else if (state !== "ready") send({ error: { code: -32002, message: "Initialize first" } });
  else if (message.method === "tools/list") {
    try { send({ result: { tools: await catalog() } }); }
    catch { send({ error: { code: -32001, message: "Scoped session unavailable" } }); }
  } else if (message.method === "tools/call" && Object.hasOwn(tools, message.params?.name)) {
    try {
      const data = await call(message.params.name, message.params.arguments ?? {});
      send({ result: { content: [{ type: "text", text: JSON.stringify(data) }] } });
    } catch (error) { send({ result: { isError: true, content: [{ type: "text", text: /^[a-z_]+$/.test(error.message) ? error.message : "request_failed" }] } }); }
  } else send({ error: { code: -32601, message: "Method or tool unavailable" } });
}
