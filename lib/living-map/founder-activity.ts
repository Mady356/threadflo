import type { SharedKnowledge } from "./shared-knowledge";
import type { ScopedSession } from "./scoped-session";
import { agentDirectory, sessionAccess, type KnowledgeActor } from "./scoped-session-service";

export type Activity = {
  notes: number;
  pending: number;
  sessions: number;
  assignments: number;
  agents: string[];
  latest?: { id: string; title: string; assignee?: string; expired?: boolean };
  decision?: { id: string; session: string; paused: boolean; fixture: boolean };
};
export type FounderActivity = Record<string, Activity>;

// Only return counters, links, and eligible public client labels. Apply membership
// before ranking. A busy unrelated component cannot hide another component's work.
export function founderActivity(store: SharedKnowledge, viewer: KnowledgeActor, components: string[]) {
  if (!viewer.founder) throw new Error("scope_denied");
  const eligibleAgents = agentDirectory();
  const result: FounderActivity = Object.create(null);
  for (const id of components) {
    result[id] = { notes: 0, pending: 0, sessions: 0, assignments: 0, agents: eligibleAgents(id) };
  }
  store.db.function("map_member", record => Number(sessionAccess(JSON.parse(String(record)), viewer)));
  const rows = store.all(`
    WITH readable AS MATERIALIZED (
      SELECT id,record,updated FROM scoped_sessions
      WHERE json_extract(record,'$.status') IN ('active','paused') AND map_member(record)
    ), work AS (
      SELECT n.component, 'note' AS kind, n.id, NULL AS session, NULL AS title,
        NULL AS assignee, 0 AS paused, 0 AS fixture, v.updatedAt AS at
      FROM component_notes n JOIN component_note_versions v ON v.id=n.id AND v.version=n.version
      WHERE v.status='open'
      UNION ALL
      SELECT c.value,'session',s.id,s.id,json_extract(s.record,'$.title'),
        json_extract(s.record,'$.assignee'),0,0,s.updated
      FROM readable s,json_each(s.record,'$.components') c WHERE json_extract(s.record,'$.status')='active'
      UNION ALL
      SELECT c.value,'decision',d.id,s.id,NULL,NULL,json_extract(s.record,'$.status')='paused',
        coalesce(json_extract(d.record,'$.assessment.fixture'),json_extract(d.record,'$.goalChange.fixture'),0),
        json_extract(d.record,'$.updated')
      FROM readable s JOIN scoped_decisions d ON d.session=s.id,json_each(d.record,'$.components') c
      WHERE json_extract(d.record,'$.status')='awaiting_approval'
        AND EXISTS(SELECT 1 FROM json_each(s.record,'$.components') WHERE value=c.value)
    ), ranked AS (
      SELECT *, count(*) OVER w AS total, count(assignee) OVER w AS assigned,
        row_number() OVER (PARTITION BY component,kind ORDER BY (assignee IS NOT NULL) DESC,at DESC,id) AS rn
      FROM work WINDOW w AS (PARTITION BY component,kind)
    ) SELECT * FROM ranked WHERE rn=1`) as {
      component: string; kind: "note" | "decision" | "session"; total: number; assigned: number;
      session: string; id: string; title: string; assignee: ScopedSession["assignee"]; paused: number; fixture: number;
    }[];
  for (const row of rows) {
    const item = result[row.component];
    if (!item) continue;
    if (row.kind === "note") item.notes = row.total;
    if (row.kind === "decision") {
      item.pending = row.total;
      item.decision = { id: row.id, session: row.session, paused: Boolean(row.paused), fixture: Boolean(row.fixture) };
    }
    if (row.kind === "session") {
      item.sessions = row.total;
      item.assignments = row.assigned;
      item.latest = { id: row.id, title: row.title, ...(row.assignee && { assignee: row.assignee,
        expired: !eligibleAgents(row.component, row.id).includes(row.assignee) }) };
    }
  }
  return result;
}
