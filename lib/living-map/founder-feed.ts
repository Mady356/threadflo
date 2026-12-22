import { containsPrivateMaterial } from "@/scripts/engineering-control-plane/phase2/profiles.mjs";
import { operatorIds } from "@/lib/observability/operators";
import { atlas } from "./atlas";
import { mapHref } from "./component-workspace";
import { journeyByComponent } from "./journeys";
import type { ScopedSession } from "./scoped-session";
import { sessionAccess, type KnowledgeActor } from "./scoped-session-service";
import type { SharedKnowledge } from "./shared-knowledge";

export type FeedKind = "note" | "session" | "output" | "decision" | "approval" | "handoff" | "assignment";
export type FeedEntry = {
  id: string; at: string; own: boolean; kind: FeedKind; title: string; detail: string; component: string; href: string;
};
export type FounderToday = {
  /** The visit before this one. Null on a first visit. */
  since: string | null;
  founders: { name: string; self: boolean; seen: string | null }[];
  entries: FeedEntry[];
  sessions: { id: string; title: string; status: ScopedSession["status"]; component: string; href: string }[];
};

// Opening Today again within this time continues the same visit, so a reload or a
// trip to the Map does not empty the list and does not rewrite the ledger.
export const visitWindow = 30 * 60_000;

export function founderName(user: { name?: string | null; email?: string | null }) {
  return (user.name?.trim() || user.email?.split("@")[0] || "Founder").slice(0, 40);
}

export function visitState(store: SharedKnowledge, founder: string, now = Date.now()) {
  const row = store.visits().find(visit => visit.founder === founder);
  const due = !row || now - Date.parse(row.seen) >= visitWindow;
  return { since: row ? due ? row.seen : row.previous : null, due };
}

/** Returns whether a visit was written. Call it once per page open, never from a polling refresh. */
export function recordVisit(store: SharedKnowledge, founder: string, name: string, now = Date.now()) {
  return store.transaction(() => {
    if (!visitState(store, founder, now).due) return false;
    store.saveVisit(founder, name, new Date(now).toISOString());
    return true;
  });
}

const actions = ["session.created", "status", "assign", "record_output", "propose", "propose_assessment", "propose_goal_change",
  "submit_decision", "approve", "engineering.handoff", "engineering.transition"];
const itemName = (id: string) => journeyByComponent[id]?.name ?? atlas[id]?.name ?? id;
const brief = (text: string, max = 140) => text.length > max ? text.slice(0, max - 1).trimEnd() + "…" : text;
const sessionLink = (component: string, session: string) => mapHref(component, "map", "work") + "&session=" + encodeURIComponent(session);

type Row = { id: string; at: string; actor: string; action: string; reference: string | null; session: string | null;
  component: string | null; text: string | null };

/**
 * What the ledger recorded, newest first: the co-founder's and agents' actions, then
 * the viewer's own (marked, for search and recent items). Session events follow the
 * session membership rule. Notes are readable by every founder, as on the notes route.
 */
export function founderToday(store: SharedKnowledge, viewer: KnowledgeActor, components: string[], name: string,
    now = Date.now(), allowlist = process.env.THREADFLO_ENGINEERING_FOUNDER_IDS ?? ""): FounderToday & { due: boolean } {
  if (!viewer.founder) throw new Error("scope_denied");
  const registered = new Set(components);
  const visits = store.visits();
  const names = new Map(visits.map(visit => [visit.founder, visit.name]));
  const who = (actor: string) => actor === viewer.id ? "You" : actor.startsWith("client:") ? actor.slice(7) : names.get(actor) ?? "Co-founder";
  store.db.function("feed_member", record => Number(sessionAccess(JSON.parse(String(record)), viewer)));
  const page = (own: boolean, limit: number) => store.all(`
    WITH readable AS MATERIALIZED (SELECT id FROM scoped_sessions WHERE feed_member(record)), events AS (
      SELECT 's' || a.sequence AS id, a.sequence AS step, a.at, a.actor, a.action, a.reference, a.session, NULL AS component, NULL AS text
      FROM scoped_session_activity a JOIN readable s ON s.id=a.session
      WHERE a.action IN (${actions.map(() => "?").join(",")})
      UNION ALL
      SELECT 'n' || v.id || ':' || v.version, v.version, v.updatedAt, v.author,
        CASE WHEN v.version=1 THEN 'note.added' ELSE 'note.' || v.status END, v.id, NULL, n.component, v.text
      FROM component_note_versions v JOIN component_notes n ON n.id=v.id
    ) SELECT * FROM events WHERE (actor=?)=? ORDER BY at DESC, step DESC, id LIMIT ?`,
    ...actions, viewer.id, Number(own), limit) as Row[];

  const sessions = new Map<string, ScopedSession | null>();
  const entries = [...page(false, 40), ...page(true, 20)].flatMap<FeedEntry>(row => {
    const actor = who(row.actor);
    const base = { id: row.id, at: row.at, own: row.actor === viewer.id };
    if (row.component) {
      if (!registered.has(row.component)) return [];
      const verb = { "note.added": "added a note", "note.open": "updated a note", "note.resolved": "resolved a note",
        "note.archived": "archived a note" }[row.action] ?? "changed a note";
      const text = row.text && row.action !== "note.archived" && !containsPrivateMaterial(row.text) ? ": " + brief(row.text) : "";
      return [{ ...base, kind: "note", title: actor + " " + verb + text, detail: "Note · " + itemName(row.component),
        component: row.component, href: mapHref(row.component, "map", "notes") + "&manage=notes" }];
    }
    if (!row.session) return [];
    if (!sessions.has(row.session)) sessions.set(row.session, store.session(row.session));
    const session = sessions.get(row.session);
    // The query already applied membership. Check again so a later change cannot leak a title.
    if (!session || !sessionAccess(session, viewer)) return [];
    const entry = (kind: FeedKind, title: string, label: string, item = session.components.find(id => registered.has(id)), anchor = "") =>
      item ? [{ ...base, kind, title: actor + " " + title, detail: label + " · " + itemName(item), component: item,
        href: sessionLink(item, session.id) + anchor }] : [];
    const { action, reference } = row;
    if (action === "session.created") return entry("session", "started work: " + session.title, "Session");
    if (action === "status") return entry("session", (reference === "paused" ? "paused: " : reference === "archived" ? "archived: " : "resumed: ")
      + session.title, "Session");
    if (action === "assign") return entry("assignment", (reference ? "assigned " + reference.replace(/^client:/, "") + " to: "
      : "removed the agent from: ") + session.title, "Session");
    if (action.startsWith("engineering.")) return entry("handoff", "handed work to engineering: " + session.title, "Handoff");
    if (action === "record_output") {
      const output = session.outputs?.find(item => item.id === reference);
      return output ? entry("output", "recorded an output: " + output.title, "Output", output.component) : [];
    }
    const decision = reference ? store.decision(reference) : null;
    if (!decision || decision.sessionId !== session.id) return [];
    const item = decision.components.find(id => registered.has(id));
    const rating = decision.assessment, goal = decision.goalChange;
    const fixture = rating?.fixture || goal?.fixture ? "Test fixture · " : "";
    const subject = rating ? "a rating of " + rating.score + "/5 for " + itemName(rating.item)
      : goal ? "goal wording for " + itemName(goal.item) + ": " + brief(decision.text) : "a decision: " + brief(decision.text);
    const approving = action === "approve";
    return entry(approving ? "approval" : "decision",
      (approving ? "approved " : action === "submit_decision" ? "asked for approval of " : "proposed ") + subject,
      fixture + (rating ? "Rating" : goal ? "Goal" : "Decision"), item, "#decision-" + encodeURIComponent(decision.id));
  });

  const allowed = operatorIds(allowlist);
  const state = visitState(store, viewer.id, now);
  return {
    ...state, entries,
    founders: [{ name, self: true, seen: null }, ...visits.filter(visit => visit.founder !== viewer.id && allowed.has(visit.founder))
      .map(visit => ({ name: visit.name, self: false, seen: visit.seen }))],
    sessions: (store.all("SELECT record FROM scoped_sessions WHERE feed_member(record) ORDER BY updated DESC,id LIMIT 40") as { record: string }[])
      .flatMap(row => {
        const { id, title, status, components } = JSON.parse(row.record) as ScopedSession;
        const component = components.find(item => registered.has(item));
        return component ? [{ id, title, status, component, href: sessionLink(component, id) }] : [];
      }),
  };
}
