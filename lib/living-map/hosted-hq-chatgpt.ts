import { createClient } from "@supabase/supabase-js";
import { containsPrivateMaterial } from "@/scripts/engineering-control-plane/phase2/profiles.mjs";
import { isOperator } from "@/lib/observability/operators";
import { getSupabaseAnonKey, getSupabaseUrl } from "@/lib/supabase/config";
import { sessionAccess, readSessionGoals } from "./scoped-session-service";
import { id, object } from "./scoped-session-schema";
import type { ScopedSession } from "./scoped-session";
import type { SharedKnowledge } from "./shared-knowledge";
import type { WorkspaceStore } from "@/scripts/engineering-control-plane/phase4/state.mjs";

const uuid = { type: "string", format: "uuid" };
const text = { type: "string" };

export function hostedHqChatGptPrincipal(claims: Record<string, unknown> | undefined, issuer: string, clientId: string, founder: string) {
  if (!clientId || !founder || claims?.iss !== issuer || claims.client_id !== clientId ||
      claims.aud !== "authenticated" || claims.role !== "authenticated" || claims.sub !== founder ||
      claims.is_anonymous === true || !isOperator(founder) ||
      !isOperator(founder, process.env.THREADFLO_ENGINEERING_FOUNDER_IDS ?? "")) return null;
  return founder;
}

export async function verifiedHostedHqChatGptUser(authorization: string | null, issuer: string) {
  const token = authorization?.match(/^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/)?.[1];
  const url = getSupabaseUrl();
  const key = getSupabaseAnonKey();
  if (!token || token.length > 4096 || !url || !key) return null;
  const auth = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(5000) }) },
  }).auth;
  const { data: verified, error } = await auth.getClaims(token);
  if (error) return null;
  const owner = hostedHqChatGptPrincipal(verified?.claims, issuer,
    process.env.THREADFLO_HQ_CHATGPT_CLIENT_ID ?? "", process.env.THREADFLO_HQ_CHATGPT_OWNER_ID ?? "");
  if (!owner) return null;
  const { data: { user }, error: userError } = await auth.getUser(token);
  return !userError && user?.id === owner && user.email_confirmed_at && !user.is_anonymous ? owner : null;
}

function sessionSummary({ id, title, status, components, updated }: ScopedSession, home: string) {
  const query = new URLSearchParams({ component: components[0], area: "map", inspector: "work", session: id });
  return { id, title, status, components, updated, href: `${home}/internal/control-room/map?${query}` };
}

type ReadContext = { store: SharedKnowledge; goals: WorkspaceStore; owner: string; home: string };

function readSession(store: SharedKnowledge, owner: string, sessionId: unknown) {
  const session = store.session(id(sessionId));
  if (!session || !sessionAccess(session, { id: owner, founder: true })) throw new Error("not_found");
  return session;
}

export const hostedHqChatGptTools = {
  list_sessions: {
    description: "Find HQ sessions you own or participate in. Filter by title or give the next cursor to continue.",
    inputSchema: {
      type: "object",
      properties: { query: { ...text, maxLength: 100 }, cursor: { ...text, maxLength: 100 } },
      additionalProperties: false,
    },
    run(input: unknown, { store, owner, home }: ReadContext) {
      const fields = object(input, ["query", "cursor"]);
      if (fields.query !== undefined && (typeof fields.query !== "string" || fields.query.length > 100))
        throw new Error("invalid_command");
      const cursor = fields.cursor === undefined ? undefined : decodeCursor(fields.cursor);
      const page = store.authorizedSessionPage(owner, fields.query?.trim() ?? "", cursor);
      return { sessions: page.sessions.map(s => sessionSummary(s, home)), next: page.next };
    },
  },
  read_session: {
    description: "Read one HQ session you own or participate in, including its notes, decisions, and recorded outputs.",
    inputSchema: { type: "object", properties: { session: uuid }, required: ["session"], additionalProperties: false },
    run(input: unknown, { store, goals, owner, home }: ReadContext) {
      const session = readSession(store, owner, object(input, ["session"]).session);
      const notes = session.notes.flatMap(ref => {
        const note = store.note(ref.component, ref.id);
        return note && !containsPrivateMaterial(note.text) ? [{ id: note.id, component: ref.component, text: note.text }] : [];
      });
      const decisions = store.decisions(session.id).slice(0, 40).map(decision => {
        const { id, status, text, rationale, evidence, assessment, goalChange, created, updated, version } = decision;
        return { id, status, text, rationale, evidence, assessment, goalChange, created, updated, version,
          revision: decision.authority?.revision ?? null };
      });
      const outputs = (session.outputs ?? []).slice(-20).map(({ id, component, title, summary, source, recordedAt }) =>
        ({ id, component, title, summary, source, recordedAt }));
      return {
        session: { ...sessionSummary(session, home), objective: session.objective,
          completionCriteria: session.completionCriteria ?? [], created: session.created },
        itemGoals: session.pinned.itemGoals ?? {}, notes, decisions, outputs,
        goals: readSessionGoals(goals, session, owner).map(({ id, title, status }) => ({ id, title, status })),
      };
    },
  },
  read_goal: {
    description: "Read a linked goal from an authorized HQ session.",
    inputSchema: { type: "object", properties: { session: uuid, goal: uuid }, required: ["session", "goal"], additionalProperties: false },
    run(input: unknown, { store, goals, owner }: ReadContext) {
      const fields = object(input, ["session", "goal"]);
      const session = readSession(store, owner, fields.session);
      const goalId = id(fields.goal);
      const goal = readSessionGoals(goals, session, owner).find(item => item.id === goalId);
      if (!goal) throw new Error("not_found");
      return { session: session.id, goal };
    },
  },
};

function decodeCursor(raw: unknown) {
  if (typeof raw !== "string" || raw.length > 100) throw new Error("invalid_command");
  const [updated, cursorId, ...rest] = raw.split("|");
  if (rest.length || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(updated)) throw new Error("invalid_command");
  return { updated, id: id(cursorId) };
}
