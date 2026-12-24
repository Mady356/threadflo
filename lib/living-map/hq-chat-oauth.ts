import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { geminiReturn, geminiServer, hqChatClient, hqChatClients, hqChatConsentPath, hqChatRegisterPath, hqChatResourceMetadataPath, hqChatScope, hqChatTokenPath,
  type HqChatClient, type HqChatConfig } from "@/lib/observability/hosted-hq-chat-config";
import { isOperator } from "@/lib/observability/operators";
import type { ChatConnectionView } from "./hq-chat-view";

/**
 * Sign-in for the HQ connector in Claude chats (docs/architecture/hq-chat-connector.md): OAuth 2.1 with PKCE, as the MCP
 * authorization specification asks. HQ is its own small authorization server because a token must be for this one
 * address and these few tools; a Supabase token (what the ChatGPT reader uses) is good for the whole Supabase project.
 *
 * Every credential is 256 random bits, given out once and kept only as a SHA-256 hash, so there is no signing secret to
 * set or leak. A credential belongs to one connection: one founder, one Claude app, one HQ address. Whether that
 * founder is still a founder is asked again on every call. Nothing here logs a request, a code or a token.
 */

export const chatLifetimes = { codeSeconds: 120, accessSeconds: 30 * 60, refreshDays: 30, raceSeconds: 10 } as const;

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const mint = (kind: "c" | "a" | "r") => `hq${kind}_` + randomBytes(32).toString("base64url");
const credential = (kind: "c" | "a" | "r", value: unknown): value is string =>
  typeof value === "string" && value.length === 47 && value.startsWith(`hq${kind}_`) && /^[A-Za-z0-9_-]+$/.test(value);
const same = (a: string, b: string) => {
  const left = createHash("sha256").update(a).digest(), right = createHash("sha256").update(b).digest();
  return timingSafeEqual(left, right);
};
/** Both founder allowlists, read again on every use. */
export const isCurrentFounder = (id: string) => isOperator(id) && isOperator(id, process.env.THREADFLO_ENGINEERING_FOUNDER_IDS ?? "");

// Migration 011 is applied by hand, some time after this code. Until it is seen once, each use first asks whether the
// tables exist, so nothing puts an error in the database log.
let stored = false;
export async function chatStored(db: Pick<Pool, "query">) {
  if (stored) return true;
  stored = Boolean((await db.query("SELECT to_regclass('threadflo_hq.chat_connections') IS NOT NULL AND to_regclass('threadflo_hq.chat_actions') IS NOT NULL AS found")).rows[0]?.found);
  return stored;
}
let recaps = false;
/** Migration 013: saved chats, and ChatGPT as a client. */
export async function chatRecapsStored(db: Pick<Pool, "query">) {
  if (recaps) return true;
  recaps = Boolean((await db.query("SELECT to_regclass('threadflo_hq.chat_recaps') IS NOT NULL AS found")).rows[0]?.found);
  return recaps;
}
let gemini = false;
/** Migration 017: Gemini as a client. It also grants the one column asked about here. */
async function geminiStored(db: Pick<Pool, "query">) {
  if (gemini) return true;
  gemini = Boolean((await db.query("SELECT has_column_privilege(to_regclass('threadflo_hq.chat_tokens'), 'expires_at', 'UPDATE') AS found")).rows[0]?.found);
  return gemini;
}
/** Whether this app can be connected with the tables HQ has now. */
export const chatClientStored = async (db: Pick<Pool, "query">, client: HqChatClient) => await chatStored(db) &&
  (client === "gemini" ? await geminiStored(db) : client !== "chatgpt" || await chatRecapsStored(db));
export const chatClientUnstoredText = (client: HqChatClient) =>
  `HQ can’t connect ${hqChatClients[client].name} yet: its database is missing migration ${client === "gemini" ? "017" : "013"}.`;
const known = "Claude, Claude Code, ChatGPT and Gemini";
export const chatUnstoredText = "HQ in chats is not set up yet: HQ’s database is missing the chat tables (migration 011).";

// ------------------------------------------------------------------ Discovery and registration

export const chatResourceMetadata = (config: HqChatConfig) => ({
  resource: config.resource, resource_name: "Threadflo HQ", authorization_servers: [config.origin],
  bearer_methods_supported: ["header"], scopes_supported: [hqChatScope],
});

export const chatServerMetadata = (config: HqChatConfig) => ({
  issuer: config.origin,
  authorization_endpoint: config.origin + hqChatConsentPath,
  token_endpoint: config.origin + hqChatTokenPath,
  registration_endpoint: config.origin + hqChatRegisterPath,
  scopes_supported: [hqChatScope], response_types_supported: ["code"], response_modes_supported: ["query"],
  grant_types_supported: ["authorization_code", "refresh_token"], code_challenge_methods_supported: ["S256"],
  token_endpoint_auth_methods_supported: ["none"], client_id_metadata_document_supported: true,
  authorization_response_iss_parameter_supported: true,
});

export const chatChallenge = (config: HqChatConfig, invalid: boolean) =>
  `Bearer resource_metadata="${config.origin}${hqChatResourceMetadataPath}", scope="${hqChatScope}"` + (invalid ? ', error="invalid_token"' : "");

export class ChatOAuthError extends Error {
  constructor(public code: "invalid_request" | "invalid_client" | "invalid_grant" | "invalid_target" | "unsupported_grant_type" | "invalid_redirect_uri"
    | "invalid_client_metadata", public description: string, public status = 400) { super(code); }
}

/**
 * Dynamic registration, for a Claude app that does not use its metadata document. HQ keeps nothing: every return
 * address must belong to one known app, and the answer is that app's fixed client id.
 */
export function registerChatClient(input: unknown) {
  const uris = input && typeof input === "object" && !Array.isArray(input) ? (input as { redirect_uris?: unknown }).redirect_uris : null;
  if (!Array.isArray(uris) || !uris.length || uris.length > 10 || !uris.every((uri): uri is string => typeof uri === "string")) {
    throw new ChatOAuthError("invalid_redirect_uri", "redirect_uris is required.");
  }
  const key = (Object.keys(hqChatClients) as HqChatClient[]).find(name => uris.every(uri => name === "gemini" ? geminiReturn(uri, true) !== null : hqChatClients[name].redirect(uri)));
  if (!key) throw new ChatOAuthError("invalid_redirect_uri", `HQ connects only to ${known}.`);
  return { client_id: hqChatClients[key].id, client_name: hqChatClients[key].name, redirect_uris: uris, token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], scope: hqChatScope };
}

// ------------------------------------------------------------------ The founder's consent

export type ChatRequest = { client: HqChatClient; redirectUri: string; challenge: string; resource: string; state: string | null };
type Read = { ok: true; request: ChatRequest } | { ok: false; url: string | null; reason: string };
/** The fields a consent form carries back. Nothing else from the address is used. */
export const chatRequestFields = ["client_id", "redirect_uri", "response_type", "code_challenge", "code_challenge_method", "resource", "state"] as const;

// Gemini's is about 2,400 characters.
const stateLimit = 6000;
/** The address a token is for. Gemini may name HQ's origin instead of the whole address, or nothing. */
const fits = (resource: string | null, client: HqChatClient, config: HqChatConfig) => resource === config.resource || (client === "gemini" && resource === config.origin);

/** Back to Claude with a code or an error. `iss` lets Claude check that the answer came from HQ (RFC 9207). */
function returnTo(config: HqChatConfig, request: Pick<ChatRequest, "redirectUri" | "state">, fields: Record<string, string>) {
  const url = new URL(request.redirectUri);
  for (const [name, value] of Object.entries(fields)) url.searchParams.set(name, value);
  if (request.state !== null) url.searchParams.set("state", request.state);
  url.searchParams.set("iss", config.origin);
  return url.href;
}

/**
 * One authorization request, checked strictly. An unknown app or return address is never redirected to: the founder
 * sees the reason in HQ. Any other mistake goes back to Claude as an OAuth error.
 */
export function readChatRequest(params: URLSearchParams, config: HqChatConfig): Read {
  const one = (name: string) => { const all = params.getAll(name); return all.length === 1 ? all[0] : null; };
  const client = hqChatClient(one("client_id"));
  if (!client) return { ok: false, url: null, reason: `HQ doesn’t know this app. It connects only to ${known}.` };
  const redirectUri = one("redirect_uri");
  if (!redirectUri || !hqChatClients[client].redirect(redirectUri)) {
    return { ok: false, url: null, reason: "The return address in this request is not that app’s own. Nothing was connected." };
  }
  // Gemini holds a person's other servers too. A code for HQ goes only to its connection to HQ.
  const server = client === "gemini" ? geminiServer(redirectUri, config.host) : null;
  if (server === "other") return { ok: false, url: null, reason: "Gemini asked for another server, not for HQ. Nothing was connected." };
  const states = params.getAll("state");
  const state = states.length === 1 && states[0].length <= stateLimit ? states[0] : null;
  const refuse = (error: string, reason: string): Read => ({ ok: false, reason, url: returnTo(config, { redirectUri, state }, { error, error_description: reason }) });
  if (states.length > 1 || (states.length && state === null)) return refuse("invalid_request", "state is not valid.");
  if (one("response_type") !== "code") return refuse("unsupported_response_type", "Only response_type=code is supported.");
  const challenge = one("code_challenge");
  if (one("code_challenge_method") !== "S256" || !challenge || !/^[A-Za-z0-9_-]{43}$/.test(challenge)) return refuse("invalid_request", "PKCE with S256 is required.");
  // Without a resource, only a return address that names HQ says which server this is for.
  const named = server === "ours" && !params.has("resource");
  if (!named && !fits(one("resource"), client, config)) return refuse("invalid_target", "resource must be " + config.resource);
  return { ok: true, request: { client, redirectUri, challenge, resource: config.resource, state } };
}

/** The founder pressed Allow: a code that lives two minutes, is used once, and works only for this exact request. */
export async function approveChatRequest(db: Pool, founder: { id: string; label: string | null }, request: ChatRequest, config: HqChatConfig, runs = false) {
  const code = mint("c");
  await db.query(`INSERT INTO threadflo_hq.chat_codes(code_hash, founder, label, client, redirect_uri, challenge, resource, runs, expires_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, clock_timestamp() + interval '${chatLifetimes.codeSeconds} seconds')`,
    [hash(code), founder.id, founder.label, request.client, request.redirectUri, request.challenge, request.resource, runs]);
  return returnTo(config, request, { code });
}
export const denyChatRequest = (request: ChatRequest, config: HqChatConfig) => returnTo(config, request, { error: "access_denied" });

// ------------------------------------------------------------------ Tokens

/** Commits whatever `run` wrote even when it answers with a refusal, so a spent code or an ended connection stays so. */
async function settled<T>(db: Pool, run: (client: PoolClient) => Promise<T | ChatOAuthError>): Promise<T> {
  const client = await db.connect();
  let answer: T | ChatOAuthError;
  try {
    await client.query("BEGIN");
    answer = await run(client);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally { client.release(); }
  if (answer instanceof ChatOAuthError) throw answer;
  return answer;
}

async function issue(client: PoolClient, connection: string) {
  const access = mint("a"), refresh = mint("r");
  await client.query(`INSERT INTO threadflo_hq.chat_tokens(token_hash, connection, kind, expires_at) VALUES
    ($1, $3, 'access', clock_timestamp() + interval '${chatLifetimes.accessSeconds} seconds'),
    ($2, $3, 'refresh', clock_timestamp() + interval '${chatLifetimes.refreshDays} days')`, [hash(access), hash(refresh), connection]);
  return { access_token: access, token_type: "Bearer", expires_in: chatLifetimes.accessSeconds, refresh_token: refresh, scope: hqChatScope };
}
const end = (client: PoolClient, connection: string, reason: "code_reused" | "refresh_reused") => client.query(
  "UPDATE threadflo_hq.chat_connections SET revoked_at=clock_timestamp(), revoked_reason=$2 WHERE id=$1 AND revoked_at IS NULL", [connection, reason]);

const refused = () => new ChatOAuthError("invalid_grant", "This sign-in is no longer valid. Connect HQ again.");

/** The client id of a Basic header, or null. */
function basicClient(authorization: string | null) {
  const encoded = authorization?.match(/^Basic ([A-Za-z0-9+/=]{1,2000})$/i)?.[1];
  if (!encoded) return null;
  try { return decodeURIComponent(Buffer.from(encoded, "base64").toString("utf8").split(":")[0]) || null; } catch { return null; }
}

/** The token endpoint: a code for the first pair of tokens, or a refresh token for the next pair. */
export async function chatTokens(db: Pool, form: URLSearchParams, config: HqChatConfig, authorization: string | null = null) {
  const one = (name: string) => {
    const all = form.getAll(name);
    if (all.length > 1) throw new ChatOAuthError("invalid_request", name + " was sent twice.");
    return all[0] ?? null;
  };
  // Gemini may name itself in a Basic header instead. No client has a secret here, so whatever is sent as one proves nothing.
  const header = basicClient(authorization), body = one("client_id");
  if (header && body && header !== body) throw new ChatOAuthError("invalid_client", "Two different clients were named.", 401);
  const client = hqChatClient(body ?? header);
  if (!client) throw new ChatOAuthError("invalid_client", `HQ connects only to ${known}.`, 401);
  const resource = one("resource");
  if (resource !== null && !fits(resource, client, config)) throw new ChatOAuthError("invalid_target", "resource must be " + config.resource);
  const grant = one("grant_type");
  if (grant === "authorization_code") {
    const code = one("code"), verifier = one("code_verifier"), redirectUri = one("redirect_uri");
    if (!credential("c", code) || !verifier || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) throw refused();
    return settled(db, async tx => {
      const { rows: [row] } = await tx.query<{ founder: string; label: string | null; client: string; redirect_uri: string; challenge: string; resource: string;
        live: boolean; used: boolean; runs: boolean; connection: string | null }>(`SELECT founder, label, client, redirect_uri, challenge, resource, runs, connection,
          expires_at > clock_timestamp() AS live, used_at IS NOT NULL AS used FROM threadflo_hq.chat_codes WHERE code_hash=$1 FOR UPDATE`, [hash(code)]);
      if (!row) return refused();
      // A code used twice may have been stolen: whatever it opened is closed.
      if (row.used) { if (row.connection) await end(tx, row.connection, "code_reused"); return refused(); }
      // Used up by any attempt, right or wrong, so nobody can guess against it.
      await tx.query("UPDATE threadflo_hq.chat_codes SET used_at=clock_timestamp() WHERE code_hash=$1", [hash(code)]);
      if (!row.live || row.client !== client || (redirectUri !== null && redirectUri !== row.redirect_uri) || row.resource !== config.resource ||
          !same(createHash("sha256").update(verifier).digest("base64url"), row.challenge) || !isCurrentFounder(row.founder)) return refused();
      const connection = randomUUID();
      await tx.query("INSERT INTO threadflo_hq.chat_connections(id, founder, label, client, resource, runs) VALUES ($1, $2, $3, $4, $5, $6)",
        [connection, row.founder, row.label, row.client, row.resource, row.runs]);
      await tx.query("UPDATE threadflo_hq.chat_codes SET connection=$2 WHERE code_hash=$1", [hash(code), connection]);
      return issue(tx, connection);
    });
  }
  if (grant === "refresh_token") {
    const token = one("refresh_token");
    if (!credential("r", token)) throw refused();
    return settled(db, async tx => {
      const { rows: [row] } = await tx.query<{ connection: string; live: boolean; replaced: boolean; race: boolean; founder: string; client: string; resource: string; revoked: boolean }>(
        `SELECT t.connection, t.expires_at > clock_timestamp() AS live, t.replaced_at IS NOT NULL AS replaced,
          coalesce(t.replaced_at > clock_timestamp() - interval '${chatLifetimes.raceSeconds} seconds', false) AS race,
          c.founder, c.client, c.resource, c.revoked_at IS NOT NULL AS revoked
        FROM threadflo_hq.chat_tokens t JOIN threadflo_hq.chat_connections c ON c.id=t.connection
        WHERE t.token_hash=$1 AND t.kind='refresh' FOR UPDATE`, [hash(token)]);
      if (!row || row.revoked || row.client !== client || row.resource !== config.resource) return refused();
      // An old refresh token seen again means two holders: end the connection. Within a few seconds it is Claude asking
      // twice at once, which is refused but ends nothing.
      if (row.replaced) { if (!row.race) await end(tx, row.connection, "refresh_reused"); return refused(); }
      if (!row.live || !isCurrentFounder(row.founder)) return refused();
      // Google cannot store a new refresh token and asks servers to keep the same one and move its end date. Such a token is
      // not noticed when it is used by two holders; it still ends with the connection, by Revoke, or after 30 unused days.
      if (client === "gemini") {
        await tx.query(`UPDATE threadflo_hq.chat_tokens SET expires_at=clock_timestamp() + interval '${chatLifetimes.refreshDays} days' WHERE token_hash=$1`, [hash(token)]);
        const access = mint("a");
        await tx.query(`INSERT INTO threadflo_hq.chat_tokens(token_hash, connection, kind, expires_at) VALUES
          ($1, $2, 'access', clock_timestamp() + interval '${chatLifetimes.accessSeconds} seconds')`, [hash(access), row.connection]);
        return { access_token: access, token_type: "Bearer", expires_in: chatLifetimes.accessSeconds, refresh_token: token, scope: hqChatScope };
      }
      await tx.query("UPDATE threadflo_hq.chat_tokens SET replaced_at=clock_timestamp() WHERE token_hash=$1", [hash(token)]);
      return issue(tx, row.connection);
    });
  }
  throw new ChatOAuthError("unsupported_grant_type", "Only authorization_code and refresh_token are supported.");
}

export type ChatCaller = { founder: string; label: string | null; connection: string; client: HqChatClient;
  /** The founder let this chat queue, approve, pause, resume and cancel jobs. */ runs: boolean };

/** Who is calling: a live access token of a connection nobody revoked, made for this address, of someone who is a founder now. */
export async function chatCaller(db: Pick<Pool, "query">, authorization: string | null, config: HqChatConfig): Promise<ChatCaller | null> {
  const token = authorization?.match(/^Bearer (\S+)$/i)?.[1];
  if (!credential("a", token)) return null;
  const { rows: [row] } = await db.query<ChatCaller & { resource: string; stale: boolean }>(`SELECT c.founder::text AS founder, c.label, c.id::text AS connection, c.client, c.resource, c.runs,
      (c.last_used_at IS NULL OR c.last_used_at < clock_timestamp() - interval '1 minute') AS stale
    FROM threadflo_hq.chat_tokens t JOIN threadflo_hq.chat_connections c ON c.id=t.connection
    WHERE t.token_hash=$1 AND t.kind='access' AND t.expires_at > clock_timestamp() AND c.revoked_at IS NULL`, [hash(token)]);
  if (!row || row.resource !== config.resource || !isCurrentFounder(row.founder)) return null;
  if (row.stale) await db.query("UPDATE threadflo_hq.chat_connections SET last_used_at=clock_timestamp() WHERE id=$1", [row.connection]);
  return { founder: row.founder, label: row.label, connection: row.connection, client: row.client, runs: row.runs === true };
}

// ------------------------------------------------------------------ Connected chats in HQ

/** Every live connection, both founders'. One nobody has used for as long as a refresh token lives has lapsed. */
export async function chatConnections(db: Pick<Pool, "query">, viewer: string): Promise<ChatConnectionView[]> {
  const { rows } = await db.query<{ id: string; founder: string; label: string | null; client: HqChatClient; runs: boolean; created_at: Date; last_used_at: Date | null }>(
    `SELECT c.id::text AS id, c.founder::text AS founder, c.label, c.client, c.runs, c.created_at, c.last_used_at FROM threadflo_hq.chat_connections c
     WHERE c.revoked_at IS NULL AND EXISTS (SELECT 1 FROM threadflo_hq.chat_tokens t WHERE t.connection=c.id AND t.kind='refresh'
       AND t.replaced_at IS NULL AND t.expires_at > clock_timestamp()) ORDER BY c.created_at DESC LIMIT 50`);
  return rows.map(row => ({ id: row.id, label: row.label, mine: row.founder === viewer, app: hqChatClients[row.client].name, runs: row.runs,
    connectedAt: row.created_at.toISOString(), lastUsedAt: row.last_used_at?.toISOString() ?? null }));
}

/** What chats did to one job: shown on the job, so an approval given in a chat is never mistaken for one given in HQ. */
export async function chatJobActions(db: Pick<Pool, "query">, goal: string) {
  if (!(await chatStored(db))) return [];
  const { rows } = await db.query<{ action: string; plan: string | null; label: string | null; at: Date }>(`SELECT a.action, a.plan_sha256 AS plan, c.label, a.at
    FROM threadflo_hq.chat_actions a JOIN threadflo_hq.chat_connections c ON c.id=a.connection WHERE a.goal=$1 AND a.done_at IS NOT NULL ORDER BY a.at DESC LIMIT 20`, [goal]);
  return rows.map(row => ({ action: row.action, planSha256: row.plan, label: row.label, at: row.at.toISOString() }));
}

/** Either founder can end any connection. It takes effect on the next call. */
export async function revokeChatConnection(db: Pick<Pool, "query">, founder: string, id: unknown) {
  if (typeof id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) return false;
  const { rowCount } = await db.query(`UPDATE threadflo_hq.chat_connections SET revoked_at=clock_timestamp(), revoked_by=$2, revoked_reason='founder'
    WHERE id=$1 AND revoked_at IS NULL`, [id, founder]);
  return Boolean(rowCount);
}
