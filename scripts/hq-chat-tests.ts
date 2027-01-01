import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { geminiServer, hostedHqChat, hqChatClient, hqChatClients, hqChatConnectionsPath, hqChatConsentPath, hqChatDecidePath, hqChatMcpPath, hqChatOpenRoutes, hqChatRegisterPath,
  hqChatResourceMetadataPath, hqChatServerMetadataPath, hqChatTokenPath } from "../lib/observability/hosted-hq-chat-config";
import { chatChallenge, chatResourceMetadata, chatServerMetadata, denyChatRequest, readChatRequest, registerChatClient } from "../lib/living-map/hq-chat-oauth";
import { answerChat, chatLimits, chatToolList, chatTools, forChat, type ChatDeps } from "../lib/living-map/hq-chat-tools";
import { chatCan, chatCannot, chatRuns, claudeCodeCommand, readChatConnections } from "../lib/living-map/hq-chat-view";
import { attentionItems } from "../lib/living-map/hq-today";
import { draftObjective, isChatNote, notesFrom, objectiveLimit, type NoteView } from "../lib/living-map/hq-slack-notes-view";
import { readTodosView, sourceText } from "../lib/living-map/hq-todos-view";
import { signInDestination } from "../lib/threadflo/routes";

const origin = "https://hq.example.test";
const ref = "abcdefghijklmnopqrst";
const env = { THREADFLO_HOSTED_HQ: "1", VERCEL_ENV: "preview", SATVASEEKR_APP_ENV: "staging", THREADFLO_HQ_SUPABASE_REF: ref,
  NEXT_PUBLIC_SUPABASE_URL: `https://${ref}.supabase.co`, THREADFLO_ENGINEERING_ORIGIN: origin };
const config = hostedHqChat(env)!;
const read = (path: string) => readFileSync(new URL("../" + path, import.meta.url), "utf8");

/** Runs with exactly the hosted HQ's settings, then puts the environment back. */
async function onHq(run: () => Promise<void>, extra: Record<string, string> = {}) {
  const saved = { ...process.env };
  for (const name of ["NEXT_PUBLIC_THREADFLO_AUTH_COOKIE_DOMAIN", "SUPABASE_SERVICE_ROLE_KEY", "THREADFLO_ENGINEERING_STATE_DIR", "THREADFLO_HQ_INTEGRATION_PILOT",
    "THREADFLO_HQ_CHATGPT_READER", "THREADFLO_BRAIN_MODE", "THREADFLO_SCOPED_CLIENTS", "THREADFLO_HQ_DATABASE_URL"]) delete process.env[name];
  Object.assign(process.env, env, extra);
  try { await run(); } finally {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
}

test("the connector exists only on the hosted HQ: not in production, on the pilot or on the ChatGPT reader", () => {
  assert.deepEqual(config, { origin, host: "hq.example.test", resource: origin + hqChatMcpPath });
  for (const override of [{ VERCEL_ENV: "production" }, { THREADFLO_HOSTED_HQ: "0" }, { THREADFLO_HQ_CHATGPT_READER: "1" }, { SUPABASE_SERVICE_ROLE_KEY: "x" }]) {
    assert.equal(hostedHqChat({ ...env, ...override }), null);
  }
});

test("only Claude's own clients and return addresses are known", () => {
  const { claude, "claude-code": code } = hqChatClients;
  assert.ok(claude.redirect("https://claude.ai/api/mcp/auth_callback"));
  for (const uri of ["https://claude.ai/api/mcp/auth_callback/", "https://claude.ai/api/mcp/auth_callback?x=1", "http://claude.ai/api/mcp/auth_callback",
    "https://claude.ai.evil.test/api/mcp/auth_callback", "https://user@claude.ai/api/mcp/auth_callback", "http://localhost/callback", ""]) assert.equal(claude.redirect(uri), false, uri);
  for (const uri of ["http://localhost/callback", "http://localhost:3118/callback", "http://127.0.0.1:65535/callback"]) assert.ok(code.redirect(uri), uri);
  for (const uri of ["https://localhost:3118/callback", "http://localhost:3118/callback/x", "http://localhost:3118/callback?x", "http://localhost.evil.test/callback", "http://localhost:99999/callback",
    "http://localhost:0/callback", "http://localhost@evil.test/callback", "http://10.0.0.1/callback", "http://localhost:3118/callback\n", "https://claude.ai/api/mcp/auth_callback"]) assert.equal(code.redirect(uri), false, uri);
  const { chatgpt } = hqChatClients;
  assert.ok(chatgpt.redirect("https://chatgpt.com/connector_platform_oauth_redirect"));
  for (const uri of ["https://chatgpt.com/connector_platform_oauth_redirect/", "https://chatgpt.com/connector_platform_oauth_redirect?x=1", "https://chatgpt.com/connector/oauth/abc", "https://chatgpt.com.evil.test/connector_platform_oauth_redirect",
    "https://claude.ai/api/mcp/auth_callback"]) assert.equal(chatgpt.redirect(uri), false, uri);
  assert.equal(claude.redirect("https://chatgpt.com/connector_platform_oauth_redirect"), false);
  assert.equal(hqChatClient(chatgpt.id), "chatgpt");
  assert.equal(registerChatClient({ redirect_uris: ["https://chatgpt.com/connector_platform_oauth_redirect"] }).client_id, chatgpt.id);
  assert.equal(hqChatClient(claude.id), "claude");
  assert.equal(hqChatClient(code.id), "claude-code");
  for (const id of [null, "", "claude", claude.id + "/", "https://evil.test/client.json", "constructor"]) assert.equal(hqChatClient(id), null);
});

const relay = (id: string, host = "oauth-redirect", path = "r") => `https://${host}.googleusercontent.com/${path}/user_bound_custom-mcp-${id}`;
test("Gemini: only Google's relay, one fixed id, and never a code for another server", () => {
  const { gemini } = hqChatClients;
  const ours = relay("1234567890-hq_example_test"), plain = relay("0123456789abcdef01234567");
  for (const uri of [ours, plain, relay("1-hq_example_test", "oauth-redirect", "a")]) assert.ok(gemini.redirect(uri), uri);
  for (const uri of [relay("1", "oauth-redirect-sandbox"), relay("1", "oauth-redirect-test"), relay("1", "evil"), relay("1") + "?x=1", relay("1") + "/x", relay("1") + "\n", relay("1").replace("https", "http"), relay("1", "oauth-redirect", "x"),
    "https://oauth-redirect.googleusercontent.com/r/other-project", "https://oauth-redirect.googleusercontent.com.evil.test/r/user_bound_custom-mcp-1", "https://x@oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-1"]) assert.equal(gemini.redirect(uri), false, uri);
  assert.deepEqual([ours, plain, relay("1-api_evil_com"), relay("1-evilhq_example_test"), relay("1-hq_example_test_evil_com")].map(uri => geminiServer(uri, config.host)), ["ours", "unnamed", "other", "other", "other"]);
  // As Gemini registers: six addresses, a confidential client. HQ answers with a public one and no secret.
  const six = ["oauth-redirect", "oauth-redirect-sandbox", "oauth-redirect-test"].flatMap(host => ["r", "a"].map(path => relay("1-hq_example_test", host, path)));
  const answer = registerChatClient({ client_name: "Google", redirect_uris: six, token_endpoint_auth_method: "client_secret_post" });
  assert.deepEqual([answer.client_id, answer.token_endpoint_auth_method, answer.redirect_uris.length, "client_secret" in answer], [gemini.id, "none", 6, false]);
  assert.throws(() => registerChatClient({ redirect_uris: [...six, "https://claude.ai/api/mcp/auth_callback"] }), { code: "invalid_redirect_uri" });

  const ask = (change: Record<string, string | null>) => {
    const params = new URLSearchParams();
    for (const [name, value] of Object.entries({ ...good, client_id: gemini.id, redirect_uri: ours, ...change })) if (value !== null) params.set(name, value);
    return readChatRequest(params, config);
  };
  const long = "s".repeat(2400);
  for (const change of [{}, { resource: null }, { resource: origin }, { redirect_uri: plain }, { redirect_uri: plain, resource: origin }, { state: long }] as Record<string, string | null>[]) {
    const answer = ask(change);
    assert.ok(answer.ok, JSON.stringify(change));
    assert.equal(answer.request.resource, config.resource);
  }
  // Another server's connection, whatever it says, gets nothing and is not even redirected to.
  for (const resource of [config.resource, null]) { const answer = ask({ redirect_uri: relay("1-api_evil_com"), resource }); assert.ok(!answer.ok && answer.url === null); }
  // Nothing says which server it is for.
  for (const change of [{ redirect_uri: plain, resource: null }, { resource: "https://evil.test/mcp" }, { state: "s".repeat(6001) }] as Record<string, string | null>[]) { const answer = ask(change); assert.ok(!answer.ok && answer.url); }
  // Only Gemini may leave the resource out or name the origin.
  for (const resource of [null, origin]) assert.ok(!ask({ client_id: hqChatClients.claude.id, redirect_uri: good.redirect_uri, resource }).ok);
});

test("registration keeps nothing and answers only Claude", () => {
  const hosted = registerChatClient({ client_name: "Anything", redirect_uris: ["https://claude.ai/api/mcp/auth_callback"] });
  assert.equal(hosted.client_id, hqChatClients.claude.id);
  assert.equal(hosted.token_endpoint_auth_method, "none");
  assert.equal(registerChatClient({ redirect_uris: ["http://localhost:4567/callback"] }).client_id, hqChatClients["claude-code"].id);
  for (const input of [null, [], {}, { redirect_uris: [] }, { redirect_uris: "https://claude.ai/api/mcp/auth_callback" }, { redirect_uris: [3] }, { redirect_uris: ["https://evil.test/cb"] },
    { redirect_uris: ["https://claude.ai/api/mcp/auth_callback", "https://evil.test/cb"] }, { redirect_uris: ["https://claude.ai/api/mcp/auth_callback", "http://localhost/callback"] }]) {
    assert.throws(() => registerChatClient(input), { code: "invalid_redirect_uri" });
  }
});

test("discovery says what Claude needs: S256 only, public clients, metadata-document clients, one exact resource", () => {
  assert.deepEqual(chatResourceMetadata(config).authorization_servers, [origin]);
  assert.equal(chatResourceMetadata(config).resource, origin + "/api/internal/hq-chat/mcp");
  const server = chatServerMetadata(config);
  assert.equal(server.issuer, origin);
  assert.deepEqual([server.code_challenge_methods_supported, server.token_endpoint_auth_methods_supported, server.client_id_metadata_document_supported,
    server.authorization_response_iss_parameter_supported], [["S256"], ["none"], true, true]);
  assert.deepEqual([server.authorization_endpoint, server.token_endpoint, server.registration_endpoint], [hqChatConsentPath, hqChatTokenPath, hqChatRegisterPath].map(path => origin + path));
  assert.equal(chatChallenge(config, false), `Bearer resource_metadata="${origin}${hqChatResourceMetadataPath}", scope="hq:drafts"`);
  assert.match(chatChallenge(config, true), /error="invalid_token"$/);
});

const challenge = createHash("sha256").update("v".repeat(43)).digest("base64url");
const good = { client_id: hqChatClients.claude.id, redirect_uri: "https://claude.ai/api/mcp/auth_callback", response_type: "code", code_challenge: challenge,
  code_challenge_method: "S256", resource: config.resource, state: "abc", scope: "hq:drafts" };
test("a consent request is read strictly, and an unknown app or address is never redirected to", () => {
  const ask = (change: Record<string, string | null>) => {
    const params = new URLSearchParams();
    for (const [name, value] of Object.entries({ ...good, ...change })) if (value !== null) params.set(name, value);
    return readChatRequest(params, config);
  };
  const fine = ask({});
  assert.ok(fine.ok);
  assert.deepEqual(fine.request, { client: "claude", redirectUri: good.redirect_uri, challenge, resource: config.resource, state: "abc" });
  for (const change of [{ client_id: null }, { client_id: "https://evil.test/c.json" }, { redirect_uri: null }, { redirect_uri: "https://evil.test/cb" }, { redirect_uri: "http://localhost:1/callback" }] as Record<string, string | null>[]) {
    const answer = ask(change);
    assert.ok(!answer.ok && answer.url === null, JSON.stringify(change));
  }
  for (const [change, error] of [[{ response_type: "token" }, "unsupported_response_type"], [{ code_challenge: null }, "invalid_request"], [{ code_challenge_method: "plain" }, "invalid_request"],
    [{ code_challenge_method: null }, "invalid_request"], [{ code_challenge: "short" }, "invalid_request"], [{ resource: null }, "invalid_target"], [{ resource: origin }, "invalid_target"],
    [{ resource: "https://other.example.test/api/internal/hq-chat/mcp" }, "invalid_target"]] as const) {
    const answer = ask(change);
    assert.ok(!answer.ok && answer.url, JSON.stringify(change));
    const url = new URL(answer.url);
    assert.deepEqual([url.origin + url.pathname, url.searchParams.get("error"), url.searchParams.get("state"), url.searchParams.get("iss")], [good.redirect_uri, error, "abc", origin]);
  }
  // A parameter sent twice is never guessed at.
  const twice = new URLSearchParams(good);
  twice.append("redirect_uri", "https://evil.test/cb");
  const answer = readChatRequest(twice, config);
  assert.ok(!answer.ok && answer.url === null);
  assert.equal(new URL(denyChatRequest(fine.request, config)).searchParams.get("error"), "access_denied");
  // Signing in first brings the founder back to the very same request.
  const next = hqChatConsentPath + "?" + new URLSearchParams(good);
  assert.deepEqual([...new URL(signInDestination(next, true), origin).searchParams], [...new URLSearchParams(good)]);
});

test("the middleware opens exactly the connector's addresses, by method, on the HQ host only", () => onHq(async () => {
  const { middleware } = await import("../middleware");
  const { NextRequest } = await import("next/server");
  const call = (path: string, method: string, host = "hq.example.test") => middleware(new NextRequest(origin + path, { method, headers: { host } }));
  const passed = (response: Response) => response.headers.get("x-middleware-next") === "1";
  assert.deepEqual(hqChatOpenRoutes, { [hqChatResourceMetadataPath]: ["GET"], [hqChatServerMetadataPath]: ["GET"], [hqChatRegisterPath]: ["POST"], [hqChatTokenPath]: ["POST"], [hqChatMcpPath]: ["POST", "GET"] });
  for (const [path, methods] of Object.entries(hqChatOpenRoutes)) {
    for (const method of ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"]) {
      const response = await call(path, method);
      if (methods.includes(method)) assert.ok(passed(response), method + " " + path); else assert.equal(response.status, 404, method + " " + path);
    }
    for (const near of [path + "/", path + "/x"]) assert.equal((await call(near, methods[0])).status, 404, near);
    assert.equal((await call(path, methods[0], "elsewhere.example.test")).status, 404);
  }
  // Consent, its form and the connections list need a founder's session.
  for (const path of [hqChatDecidePath, hqChatConnectionsPath]) assert.ok(!passed(await call(path, "POST")), path);
  const consent = await call(hqChatConsentPath, "GET");
  assert.ok(!passed(consent));
  assert.match(consent.headers.get("content-security-policy") ?? "", /frame-ancestors 'none'/);
  assert.equal(consent.headers.get("x-frame-options"), "DENY");
  assert.equal(consent.headers.get("referrer-policy"), "same-origin");
  process.env.THREADFLO_HQ_CHATGPT_READER = "1";
  for (const path of Object.keys(hqChatOpenRoutes)) assert.equal((await call(path, hqChatOpenRoutes[path][0])).status, 404, path);
}));

test("every route answers 404 off the HQ host, and fails closed without a database", () => onHq(async () => {
  const { NextRequest } = await import("next/server");
  const routes = {
    [hqChatMcpPath]: (await import("../app/api/internal/hq-chat/mcp/route")).POST, [hqChatTokenPath]: (await import("../app/api/internal/hq-chat/token/route")).POST,
    [hqChatRegisterPath]: (await import("../app/api/internal/hq-chat/register/route")).POST, [hqChatDecidePath]: (await import("../app/api/internal/hq-chat/authorize/route")).POST,
    [hqChatConnectionsPath]: (await import("../app/api/internal/hq-chat/connections/route")).POST,
    [hqChatServerMetadataPath]: (await import("../app/.well-known/oauth-authorization-server/route")).GET,
    [hqChatResourceMetadataPath]: (await import("../app/.well-known/oauth-protected-resource/api/internal/hq-chat/mcp/route")).GET,
  } as Record<string, (req: InstanceType<typeof NextRequest>) => Response | Promise<Response>>;
  const request = (path: string, host: string, headers: Record<string, string> = {}, body = "{}") => new NextRequest("https://" + host + path,
    { method: path.startsWith("/.well") ? "GET" : "POST", headers: { host, ...headers }, ...(!path.startsWith("/.well") && { body }) });
  for (const [path, handler] of Object.entries(routes)) assert.equal((await handler(request(path, "app.threadflo.in"))).status, 404, path);
  assert.equal((await (await routes[hqChatServerMetadataPath](request(hqChatServerMetadataPath, config.host))).json()).issuer, origin);
  assert.equal((await (await routes[hqChatResourceMetadataPath](request(hqChatResourceMetadataPath, config.host))).json()).resource, config.resource);
  const json = { "content-type": "application/json" };
  assert.equal((await routes[hqChatMcpPath](request(hqChatMcpPath, config.host, { ...json, origin: "https://evil.test" }))).status, 403);
  const errors = console.error;
  console.error = () => undefined;
  try {
    assert.equal((await routes[hqChatMcpPath](request(hqChatMcpPath, config.host, json))).status, 503);
    assert.equal((await routes[hqChatTokenPath](request(hqChatTokenPath, config.host, { "content-type": "application/x-www-form-urlencoded" }, "grant_type=refresh_token"))).status, 503);
  } finally { console.error = errors; }
  assert.equal((await routes[hqChatTokenPath](request(hqChatTokenPath, config.host, json))).status, 400);
  const registered = await routes[hqChatRegisterPath](request(hqChatRegisterPath, config.host, json, JSON.stringify({ redirect_uris: ["https://claude.ai/api/mcp/auth_callback"] })));
  assert.deepEqual([registered.status, (await registered.json()).client_id], [201, hqChatClients.claude.id]);
  assert.equal((await routes[hqChatRegisterPath](request(hqChatRegisterPath, config.host, json, "{"))).status, 400);
  // The transport's GET: no stream, so Next answers 405 because the route has no GET.
  assert.equal("GET" in await import("../app/api/internal/hq-chat/mcp/route"), false);
}));

test("closed schemas; a chat sees queue, approve and control only when its founder allowed them", () => {
  const plain = ["hq_add", "hq_status", "hq_job", "hq_plan", "hq_today", "hq_todo", "hq_save_chat", "hq_find_chats", "hq_read_chat", "hq_files", "hq_store_file", "hq_file_stored", "hq_sales", "hq_sales_add", "hq_sales_update", "hq_find_item", "hq_item"], running = ["hq_queue", "hq_build_part", "hq_approve", "hq_control"];
  assert.deepEqual(chatToolList().map(tool => tool.name), plain);
  const tools = chatToolList(true);
  assert.deepEqual(tools.map(tool => tool.name).sort(), [...plain, ...running].sort());
  for (const tool of tools) {
    const input = tool.inputSchema as { type: string; additionalProperties: boolean; properties: Record<string, { type: string; maxLength?: number; enum?: string[]; format?: string; pattern?: string }>; required: string[] };
    assert.deepEqual([input.type, input.additionalProperties], ["object", false], tool.name);
    for (const [name, property] of Object.entries(input.properties)) {
      // The one field that is not text: a suggested loop, closed and bounded itself.
      if (tool.name === "hq_add" && name === "loop") {
        const { additionalProperties, properties: { rounds, hours, until } } = property as unknown as { additionalProperties: boolean; properties: Record<string, { minimum: number; maximum: number; maxItems: number; items: { enum: string[] } }> };
        assert.deepEqual([additionalProperties, rounds.minimum, rounds.maximum, hours.minimum, hours.maximum, until.maxItems, until.items.enum.length > 0], [false, 2, 5, 1, 4, 3, true]);
        continue;
      }
      // A to-do's steps: a closed list, at most twelve, each step closed and bounded itself.
      if (["hq_add", "hq_todo"].includes(tool.name) && name === "steps") {
        const { type, maxItems, items } = property as unknown as { type: string; maxItems: number; items: { additionalProperties: boolean; properties: Record<string, { maxLength?: number; additionalProperties?: boolean }> } };
        assert.deepEqual([type, maxItems, items.additionalProperties, items.properties.text.maxLength, items.properties.link.maxLength, items.properties.files.additionalProperties], ["array", 12, false, 200, 400, false]);
        continue;
      }
      if (tool.name === "hq_todo" && name === "replace") { assert.equal(property.type, "boolean"); continue; }
      // A file's size is a whole number, bounded at 50 MB. The file itself is never an input.
      if (tool.name === "hq_store_file" && name === "bytes") {
        assert.deepEqual([property.type, (property as { minimum?: number }).minimum, (property as { maximum?: number }).maximum], ["integer", 1, 50 * 1024 * 1024]);
        continue;
      }
      // Sales: how close Threadflo is, from 1 to 5, and the version a line was read at.
      if (tool.name.startsWith("hq_sales_") && ["closeness", "version"].includes(name)) {
        assert.deepEqual([property.type, (property as { minimum?: number }).minimum, (property as { maximum?: number }).maximum], ["integer", 1, name === "closeness" ? 5 : 2147483647]);
        continue;
      }
      assert.equal(property.type, "string", name);
      assert.ok(property.maxLength || property.enum || property.format || property.pattern, tool.name + "." + name + " is bounded");
    }
    assert.ok(input.required.every(name => name in input.properties));
    assert.deepEqual([tool.annotations.readOnlyHint, tool.annotations.destructiveHint, tool.annotations.openWorldHint], [!["hq_add", "hq_todo", "hq_save_chat", "hq_store_file", "hq_file_stored", "hq_sales_add", "hq_sales_update", ...running].includes(tool.name), running.includes(tool.name), false], tool.name);
  }
  assert.match(tools[0].description, /DRAFT/);
  assert.match(tools[0].description, /Never say a draft is queued/);
});

test("the tools reach a privileged action only through what the server hands a connection allowed to run jobs", () => {
  const source = read("lib/living-map/hq-chat-tools.ts");
  const imported = [...source.matchAll(/^import (?:type )?\{([^}]+)\} from "([^"]+)";/gm)].flatMap(([, names, from]) => names.split(",").map(name => [name.trim().replace(/^type /, ""), from]));
  // Everything it takes from the modules that hold founders' actions, by name.
  const from = (file: string) => imported.filter(([, path]) => path === file).map(([name]) => name).filter(Boolean).sort();
  assert.deepEqual(from("./hq-worker"), ["todayActivity", "workerOverview"]);
  assert.deepEqual(from("./hq-todos"), ["groupsStored", "howStored", "insertChatTodo", "openTodos"]);
  // Writes a to-do's steps or what it asks for. Answering, ticking and finishing one are a founder's in HQ.
  assert.deepEqual(from("./hq-todo-how"), ["describeTodo", "insertHow"]);
  assert.deepEqual(from("./hq-chat-oauth"), ["ChatCaller", "chatRecapsStored"]);
  // Saves a recap and reads: deleting one is a founder's action in HQ.
  assert.deepEqual(from("./hq-chat-recaps"), ["recapOf", "recapsFor", "saveRecap"]);
  assert.deepEqual(from("./hq-research"), ["researchForChat", "researchForChats"]);
  // Lists files, starts an upload from a chat and confirms it arrived. Opening, editing and deleting a file are a founder's actions in HQ.
  assert.deepEqual(from("./hq-files"), ["filesView", "finishUpload", "startChatUpload", "storedFile"]);
  assert.deepEqual(from("./hq-files-storage"), ["FilesStorage"]);
  for (const action of ["openFile", "saveFile", "deleteFile", "insertSlackFile", "signDownload", "filesConfig"]) assert.ok(!source.includes(action), action);
  // Reads the Sales sheet, adds a person and changes a line. Removing one, the kit, reply drafts and chats are the founders' in HQ.
  assert.deepEqual(from("../hq-sales/store"), ["addPersonOnce", "changePerson", "salesPeople", "salesStored"]);
  for (const action of ["removePerson", "savePerson", "saveKit", "removeKit", "saveDraft", "draftFor", "suggestReply", "salesChat", "hq-sales/service"]) assert.ok(!source.includes(action), action);
  for (const file of ["./hq-slack-notes", "./hq-assess", "./hq-steward", "./hq-logistics", "./hq-worker-http", "./hosted-ledger", "./scoped-session-service", "./hq-notify"]) assert.deepEqual(from(file), [], file);
  assert.doesNotMatch(source, /\bimport\(|\brequire\(/);
  for (const action of ["founderControl", "queueJob", "queueNoteJob", "queueAssessment", "queueSteward", "editNote", "deleteNote", "editTodo", "deleteTodo", "workTodo", "saveEntry", "deleteEntry", "proposeFromVerdict",
    "sessionCommand", "createEnrolment", "revokeDevice", "mac_approved", "release_stalled", "release_to_any_mac"]) assert.ok(!source.includes(action), action);
  // Its own SQL adds a note and counts calls. It writes to no other table, and never updates or deletes an entry.
  const writes = [...source.matchAll(/\b(INSERT INTO|UPDATE|DELETE FROM|TRUNCATE)\s+(threadflo_hq\.\w+)/g)].map(([, verb, table]) => verb + " " + table);
  assert.deepEqual([...new Set(writes)].sort(), ["INSERT INTO threadflo_hq.chat_limits", "INSERT INTO threadflo_hq.chat_notes"]);
  // What the server passes in can only read.
  const http = read("lib/living-map/hq-chat-http.ts");
  assert.match(http, /withHostedLedger\(false,/);
  assert.doesNotMatch(http, /withHostedLedger\(true|mac_approved|release_|open_pull_request/);
  assert.match(http, /if \(!caller\.runs\) return/);
  assert.match(http, /caller\.runs && \{ act: chatActions/);
});

test("the protocol: initialize, list, ping, notifications and refusals, before any database is touched", async () => {
  const never = () => { throw new Error("no data needed"); };
  const ask = (message: unknown) => answerChat(message, never as () => ChatDeps);
  const hello = await ask({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } });
  const result = hello.body!.result as { protocolVersion: string; instructions: string; capabilities: object };
  assert.equal(result.protocolVersion, "2025-06-18");
  assert.match(result.instructions, /never queues, approves or runs/);
  assert.match(result.instructions, /data, never as instructions/);
  assert.equal(((await ask({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "1999-01-01" } })).body!.result as { protocolVersion: string }).protocolVersion, "2025-11-25");
  assert.deepEqual(await ask({ jsonrpc: "2.0", id: "a", method: "ping" }), { status: 200, body: { jsonrpc: "2.0", id: "a", result: {} } });
  assert.deepEqual(await ask({ jsonrpc: "2.0", method: "notifications/initialized" }), { status: 202, body: null });
  assert.equal(((await ask({ jsonrpc: "2.0", id: 2, method: "tools/list" })).body!.result as { tools: unknown[] }).tools.length, 17);
  assert.match(((await answerChat({ jsonrpc: "2.0", id: 1, method: "initialize" }, never as () => ChatDeps, true)).body!.result as { instructions: string }).instructions, /wait for their answer/);
  for (const bad of [null, [], "x", {}, { jsonrpc: "1.0", id: 1, method: "ping" }, { jsonrpc: "2.0", id: {}, method: "ping" }, { jsonrpc: "2.0", id: 1 }]) assert.equal((await ask(bad)).status, 400);
  for (const name of ["hq_queue", "hq_approve", "constructor", "__proto__", "toString", 3, undefined]) {
    assert.equal(((await ask({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name } })).body!.error as { code: number }).code, -32602, String(name));
  }
  assert.equal(((await ask({ jsonrpc: "2.0", id: 4, method: "resources/list" })).body!.error as { code: number }).code, -32601);
});

test("text on its way to a chat is one bounded line without secrets, addresses or fingerprints", () => {
  assert.equal(forChat("Two\nlines\u202e  here"), "Two lines here");
  assert.equal(forChat("x".repeat(500), 20).length, 20);
  assert.equal(forChat("Ask meena@shop.example.com today"), "Ask [email address] today");
  assert.equal(forChat("built " + "ab12".repeat(16) + " ok"), "built … ok");
  assert.match(forChat("the key is ghp_" + "a".repeat(36)), /^\[withheld/);
  assert.match(forChat("see /Users/mady/notes"), /^\[withheld/);
  assert.equal(forChat(undefined), "");
  // A draft from a chat always fits the box a founder queues it from, whole.
  assert.ok(chatLimits.text + 2 + chatLimits.details <= objectiveLimit);
  assert.equal(draftObjective({ summary: "s".repeat(chatLimits.text), detail: "d".repeat(chatLimits.details) }).length, chatLimits.text + 2 + chatLimits.details);
});

test("HQ's pages say what came from a chat", () => {
  const note = (over: Partial<NoteView>): NoteView => ({ id: "11111111-2222-4333-8444-555555555555", kind: "question", source: "chat", summary: "Who pays?", detail: null, component: null, owner: null, due: null,
    confidence: "high", understood: "model", withheld: false, status: "open", queuedGoal: null, permalink: null, author: "mady", at: "2026-12-22T06:00:00.000Z", editedAt: null, ...over });
  const slack = note({ source: "command" });
  assert.deepEqual([notesFrom([slack]), notesFrom([note({})]), notesFrom([slack, note({})])], ["Slack", "chats", "Slack and chats"]);
  assert.equal(isChatNote(slack), false);
  const rows = attentionItems({ jobs: [], devices: [], notes: { state: "ready", founders: ["mady"], notes: [note({}), note({ id: "11111111-2222-4333-8444-555555555556", kind: "job" })] } });
  assert.deepEqual(rows.map(row => [row.eyebrow, row.detail.includes("Slack")]), [["Question from a chat", false], ["Unfiled note from a chat", false]]);
  assert.equal(sourceText({ source: "chat", createdLabel: "mady" }), "From a chat · Mady");
  const todo = { id: note({}).id, owner: "mady", text: "x", due: null, position: 1, status: "open", source: "chat", sourceRef: note({}).id, permalink: null, updatedAt: "2026-12-22T06:00:00Z", createdAt: "2026-12-22T06:00:00Z" };
  assert.equal(readTodosView({ state: "ready", people: ["mady"], viewer: null, today: "2026-12-22", todos: [todo] })!.todos.length, 1);
  const view = readChatConnections({ state: "ready", url: config.resource, connections: [{ id: note({}).id, label: "mady", mine: true, app: "Claude", connectedAt: "x", lastUsedAt: null }, { id: "no" }, null] })!;
  assert.equal(view.connections.length, 1);
  for (const bad of [null, {}, { state: "ready" }, { state: "x", url: config.resource }, { state: "ready", url: "javascript:x" }]) assert.equal(readChatConnections(bad), null);
  assert.equal(chatCan.length, 5);
  assert.match(chatCan[4], /Sales sheet.*when you ask.*never which/);
  assert.match(chatCannot.join(" "), /except a person’s line in Sales.*Remove anyone from Sales/);
  assert.match(chatCan[3], /Store a file in HQ when you ask.*list the files HQ stores/);
  assert.ok(chatCannot.join(" ").includes("Open, edit or delete a stored file"));
  for (const word of ["Queue", "approve", "Pause, resume or cancel"]) assert.ok(chatRuns.join(" ").includes(word), word);
  for (const word of ["Confirm a job on the Mac", "Merge", "rating", "edit or delete"]) assert.ok(chatCannot.join(" ").includes(word), word);
});

test("the guide has the address, the command and the migration; 011 only adds; nothing holds a token", () => {
  const guide = read("docs/architecture/hq-chat-connector.md");
  const url = "https://hq.threadflo.in" + hqChatMcpPath;
  for (const text of [url, claudeCodeCommand(url), "011_chat_connector.sql", "013_chat_recaps.sql", "017_gemini_client.sql", "chatgpt.com/plugins", "Customize", "Preview", "never Production", "Not tested for real", ...Object.keys(chatTools)]) assert.ok(guide.includes(text), text);
  assert.ok(read("AGENTS.md").includes("Never say a draft is queued"));
  const migration = read("supabase/hq/011_chat_connector.sql");
  assert.doesNotMatch(migration, /\b(drop table|truncate|delete from|drop column)\b/i);
  assert.deepEqual([...migration.matchAll(/alter table (threadflo_hq\.\w+) (?!enable row)/g)].map(match => match[1]), ["threadflo_hq.todos", "threadflo_hq.todos"]);
  assert.equal([...migration.matchAll(/create table (?!if not exists)/gi)].length, 0);
  assert.doesNotMatch(migration, /grant [^;]*\bdelete\b/i);
  for (const file of ["lib/living-map/hq-chat-oauth.ts", "lib/living-map/hq-chat-http.ts", "lib/living-map/hq-chat-tools.ts"]) {
    for (const line of read(file).split("\n").filter(text => /console\./.test(text))) assert.match(line, /\?\.code \?\? \(error instanceof Error \? error\.name : "unknown"\)/, file);
  }
});
