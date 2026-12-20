import type { BrainIndex } from "./brain-index";
import { createHash } from "node:crypto";
import { ComponentNotes } from "./component-notes";
import { decisionRecordedTime, type Decision, type ScopedSession, type SessionActivity, type SessionOutput } from "./scoped-session";

const encode = JSON.stringify;
const decode = <T>(row: unknown): T => JSON.parse((row as { record: string }).record);
const historyPageSize = 40;
export type DecisionHistoryCursor = { id: string; at: number | null };
export type InboxSection = "approvals" | "threads";
export type InboxItem = DecisionHistoryCursor & {
  session: string;
  components: string[];
  title: string;
  kind: "thread" | "assessment" | "goal" | "decision";
  paused: boolean;
  fixture: boolean;
};
export type InboxPage = { viewer: string; items: InboxItem[]; next: string | null };
export type FounderVisit = { founder: string; seen: string; previous: string | null; name: string };

export class SharedKnowledge extends ComponentNotes {
  constructor(filename: string) {
    super(filename);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS scoped_brain_index (
        slot INTEGER PRIMARY KEY CHECK(slot=1), record TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS scoped_sessions (
        id TEXT PRIMARY KEY, updated TEXT NOT NULL, record TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS scoped_session_versions (
        session TEXT NOT NULL REFERENCES scoped_sessions(id), version INTEGER NOT NULL, record TEXT NOT NULL,
        PRIMARY KEY(session,version)
      );
      CREATE TABLE IF NOT EXISTS scoped_decisions (
        id TEXT PRIMARY KEY, session TEXT NOT NULL REFERENCES scoped_sessions(id), record TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS scoped_decisions_session ON scoped_decisions(session);
      CREATE UNIQUE INDEX IF NOT EXISTS scoped_current_assessment ON scoped_decisions(
        json_extract(record, '$.assessment.fixture'), json_extract(record, '$.assessment.item')
      ) WHERE json_extract(record, '$.status')='approved' AND json_extract(record, '$.authority.mode')='ledger';
      CREATE UNIQUE INDEX IF NOT EXISTS scoped_current_item_goal ON scoped_decisions(
        json_extract(record, '$.goalChange.fixture'), json_extract(record, '$.goalChange.item')
      ) WHERE json_extract(record, '$.status')='approved' AND json_extract(record, '$.authority.mode')='ledger';
      CREATE TABLE IF NOT EXISTS scoped_decision_versions (
        decision TEXT NOT NULL REFERENCES scoped_decisions(id), version INTEGER NOT NULL, record TEXT NOT NULL,
        PRIMARY KEY(decision,version)
      );
      CREATE TABLE IF NOT EXISTS scoped_session_activity (
        sequence INTEGER PRIMARY KEY, session TEXT NOT NULL REFERENCES scoped_sessions(id), actor TEXT NOT NULL,
        at TEXT NOT NULL, action TEXT NOT NULL, reference TEXT
      );
      CREATE INDEX IF NOT EXISTS scoped_activity_session ON scoped_session_activity(session, sequence);
      CREATE TABLE IF NOT EXISTS scoped_requests (
        actor TEXT NOT NULL, key TEXT NOT NULL, fingerprint TEXT NOT NULL, receipt TEXT NOT NULL,
        PRIMARY KEY(actor,key)
      );
      CREATE TABLE IF NOT EXISTS founder_visits (
        founder TEXT PRIMARY KEY, seen TEXT NOT NULL, previous TEXT, name TEXT NOT NULL
      );
    `);
  }

  // When each founder last opened Today. The visit before it bounds "Since you were last here".
  visits() {
    return this.all("SELECT founder,seen,previous,name FROM founder_visits ORDER BY founder") as FounderVisit[];
  }

  saveVisit(founder: string, name: string, seen: string) {
    this.write(`INSERT INTO founder_visits(founder,seen,previous,name) VALUES(?,?,NULL,?)
      ON CONFLICT(founder) DO UPDATE SET previous=seen,seen=excluded.seen,name=excluded.name`, founder, seen, name);
  }

  brainIndex() {
    const row = this.one("SELECT record FROM scoped_brain_index WHERE slot=1");
    return row ? decode<BrainIndex>(row) : null;
  }

  saveBrainIndex(index: BrainIndex, previous?: string | null) {
    if (previous !== undefined && (this.brainIndex()?.observedAt ?? null) !== previous) throw new Error("brain_refresh_conflict");
    this.write("INSERT INTO scoped_brain_index VALUES(1,?) ON CONFLICT(slot) DO UPDATE SET record=excluded.record", encode(index));
  }

  session(id: string) {
    const row = this.one("SELECT record FROM scoped_sessions WHERE id=?", id);
    return row ? decode<ScopedSession>(row) : null;
  }

  sessions(component?: string) {
    const rows = component ? this.all(`SELECT record FROM scoped_sessions
      WHERE EXISTS(SELECT 1 FROM json_each(record, '$.components') WHERE value=?)
      ORDER BY updated DESC,id LIMIT 40`, component)
      : this.all("SELECT record FROM scoped_sessions ORDER BY updated DESC,id LIMIT 40");
    return rows.map(decode<ScopedSession>);
  }

  authorizedSessionPage(owner: string, query: string, after?: { updated: string; id: string }) {
    const limit = 20;
    const rows = this.all(`
      SELECT record FROM scoped_sessions
      WHERE (json_extract(record, '$.creator') = :owner OR EXISTS(
        SELECT 1 FROM json_each(record, '$.participants') WHERE value = :owner
      )) AND instr(lower(json_extract(record, '$.title')), lower(:query)) > 0
      AND (:updated IS NULL OR updated < :updated OR (updated = :updated AND id > :id))
      ORDER BY updated DESC,id ASC LIMIT :limit
    `, { owner, query, updated: after?.updated ?? null, id: after?.id ?? null, limit: limit + 1 });
    const sessions = rows.slice(0, limit).map(decode<ScopedSession>);
    const last = sessions[sessions.length - 1];
    return { sessions, next: rows.length > limit ? `${last.updated}|${last.id}` : null };
  }

  saveSession(value: ScopedSession) {
    this.write("INSERT INTO scoped_sessions VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET updated=excluded.updated,record=excluded.record",
      value.id, value.updated, encode(value));
    this.write("INSERT INTO scoped_session_versions VALUES(?,?,?)", value.id, value.version, encode(value));
  }

  recentOutputs(component: string, canRead: (session: ScopedSession) => boolean, session?: string) {
    this.db.function("can_read_output_session", record => Number(canRead(JSON.parse(String(record)))));
    return this.all(`
      WITH readable AS MATERIALIZED (
        SELECT id, record FROM scoped_sessions
        WHERE (? IS NULL OR id=?) AND
          EXISTS(SELECT 1 FROM json_each(record, '$.components') WHERE value=?) AND can_read_output_session(record)
      )
      SELECT output.value AS record FROM readable JOIN json_each(readable.record, '$.outputs') output
      WHERE json_extract(output.value, '$.component')=?
      ORDER BY json_extract(output.value, '$.recordedAt') DESC, readable.id, json_extract(output.value, '$.id') LIMIT 8
    `, session ?? null, session ?? null, component, component).map(decode<SessionOutput>);
  }

  decision(id: string) {
    const row = this.one("SELECT record FROM scoped_decisions WHERE id=?", id);
    return row ? decode<Decision>(row) : null;
  }

  decisions(session: string) {
    return this.all(`SELECT record FROM scoped_decisions WHERE session=?
      ORDER BY json_extract(record, '$.updated') DESC,id LIMIT 41`, session).map(decode<Decision>);
  }

  // A quiet thread can still have a pending decision. Filter before paging rather
  // than deriving either queue from the bounded, most-recent session index.
  founderInbox(section: InboxSection, canRead: (session: ScopedSession) => boolean, after?: DecisionHistoryCursor) {
    this.db.function("can_read_inbox_session", record => Number(canRead(JSON.parse(String(record)))));
    this.db.function("inbox_recorded_millis", { deterministic: true },
      (updated, created) => decisionRecordedTime(updated, created)?.millis ?? null);
    const size = 8;
    const candidates = section === "approvals"
      ? `SELECT d.id, s.id AS session, s.status, d.record
         FROM readable s JOIN scoped_decisions d ON d.session=s.id
         WHERE json_extract(d.record,'$.status')='awaiting_approval'`
      : `SELECT id, id AS session, status, record FROM readable WHERE status='active'`;
    const rows = this.all(`
      WITH readable AS MATERIALIZED (
        SELECT id, record, json_extract(record,'$.status') AS status FROM scoped_sessions
        WHERE json_extract(record,'$.status') IN ('active','paused') AND can_read_inbox_session(record)
      ), candidates AS (${candidates}), ranked AS (
        SELECT *, inbox_recorded_millis(json_extract(record,'$.updated'),json_extract(record,'$.created')) AS at
        FROM candidates
      )
      SELECT * FROM ranked
      WHERE :cursorId IS NULL OR at < :cursorTime OR (at IS :cursorTime AND id > :cursorId)
        OR (at IS NULL AND :cursorTime IS NOT NULL)
      ORDER BY at DESC, id ASC LIMIT :limit`,
      { cursorId: after?.id ?? null, cursorTime: after?.at ?? null, limit: size + 1 }
    ) as (DecisionHistoryCursor & { session: string; status: string; record: string })[];
    const items = rows.slice(0, size).map<InboxItem>(row => {
      const { id, at, session } = row;
      const base = { id, at, session, paused: row.status === "paused" };
      if (section === "threads") {
        const { title, components } = decode<ScopedSession>(row);
        return { ...base, title, components, kind: "thread", fixture: false };
      }
      const { text, components, assessment, goalChange } = decode<Decision>(row);
      return { ...base, title: text, components, kind: assessment ? "assessment" : goalChange ? "goal" : "decision",
        fixture: Boolean(assessment?.fixture || goalChange?.fixture) };
    });
    const last = items[items.length - 1];
    return { items, next: rows.length > size ? { id: last.id, at: last.at } : null };
  }

  decisionHistory(canRead: (session: ScopedSession) => boolean, session?: string, component?: string, after?: DecisionHistoryCursor) {
    this.db.function("can_read_history_session", (record) => Number(canRead(JSON.parse(String(record)))));
    this.db.function("decision_recorded_millis", { deterministic: true },
      (updated, created) => decisionRecordedTime(updated, created)?.millis ?? null);
    // Narrow to authorized sessions in the same read snapshot before ranking their decisions.
    const rows = this.all(`
      WITH readable_sessions AS MATERIALIZED (
        SELECT id FROM scoped_sessions
        WHERE ${session ? "id = :session AND" : ""} can_read_history_session(record)
      ), decisions AS (
        SELECT d.id, d.record,
          decision_recorded_millis(json_extract(d.record, '$.updated'), json_extract(d.record, '$.created')) AS at
        FROM readable_sessions s CROSS JOIN scoped_decisions d ON d.session = s.id
        WHERE :component IS NULL OR EXISTS (SELECT 1 FROM json_each(d.record, '$.components') WHERE value = :component)
      )
      SELECT id, record, at FROM decisions
      WHERE :cursorId IS NULL OR at < :cursorTime OR (at IS :cursorTime AND id > :cursorId)
        OR (at IS NULL AND :cursorTime IS NOT NULL)
      ORDER BY at DESC, id ASC LIMIT :limit`,
      { ...(session && { session }), component: component ?? null, cursorId: after?.id ?? null,
        cursorTime: after?.at ?? null, limit: historyPageSize + 1 }) as (DecisionHistoryCursor & { record: string })[];
    const page = rows.slice(0, historyPageSize);
    const last = page[page.length - 1];
    return {
      decisions: page.map(decode<Decision>),
      next: rows.length > historyPageSize ? { id: last.id, at: last.at } : null,
    };
  }

  approvedAssessments(fixture: boolean, item?: string) {
    return this.all(`SELECT record FROM scoped_decisions WHERE json_extract(record, '$.status')='approved'
      AND json_extract(record, '$.authority.mode')='ledger' AND json_extract(record, '$.assessment.fixture')=?
      ${item ? "AND json_extract(record, '$.assessment.item')=?" : ""}`, Number(fixture), ...(item ? [item] : []))
      .map(decode<Decision>);
  }

  approvedItemGoals(fixture: boolean, item?: string) {
    return this.all(`SELECT record FROM scoped_decisions WHERE json_extract(record, '$.status')='approved'
      AND json_extract(record, '$.authority.mode')='ledger' AND json_extract(record, '$.goalChange.fixture')=?
      ${item ? "AND json_extract(record, '$.goalChange.item')=?" : ""}`, Number(fixture), ...(item ? [item] : []))
      .map(decode<Decision>);
  }

  relatedDecisions(components: string[], authority?: "brain" | "fixture") {
    return this.all(`SELECT record FROM scoped_decisions
      WHERE EXISTS (SELECT 1 FROM json_each(record, '$.components') c JOIN json_each(?) s ON c.value=s.value)
      AND (? IS NULL OR json_extract(record, '$.authority.mode')=?)
      ORDER BY json_extract(record, '$.updated') DESC,id LIMIT 80`, encode(components), authority ?? null, authority ?? null)
      .map(decode<Decision>).filter(item => item.components.every(component => components.includes(component)));
  }

  successor(id: string) {
    const row = this.one(`SELECT record FROM scoped_decisions WHERE json_extract(record, '$.previous.id')=?
      AND json_extract(record, '$.approval') IS NOT NULL LIMIT 1`, id);
    return row ? decode<Decision>(row) : null;
  }

  saveDecision(value: Decision) {
    this.write("INSERT INTO scoped_decisions VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET record=excluded.record",
      value.id, value.sessionId, encode(value));
    this.write("INSERT INTO scoped_decision_versions VALUES(?,?,?)", value.id, value.version, encode(value));
  }

  activity(session: string) {
    return this.all("SELECT at,actor,action,reference FROM scoped_session_activity WHERE session=? ORDER BY sequence DESC LIMIT 50",
      session) as SessionActivity[];
  }

  sessionEvent(session: string, actor: string, action: string, reference: string | null) {
    this.write("INSERT INTO scoped_session_activity(session,actor,at,action,reference) VALUES(?,?,?,?,?)",
      session, actor, new Date().toISOString(), action, reference);
  }

  once<T>(actor: string, key: string, body: unknown, run: () => T): T {
    const fingerprint = createHash("sha256").update(encode(body)).digest("hex");
    return this.transaction(() => {
      const prior = this.one("SELECT fingerprint,receipt FROM scoped_requests WHERE actor=? AND key=?", actor, key);
      if (prior) {
        if (prior.fingerprint !== fingerprint) throw new Error("idempotency_conflict");
        return JSON.parse(String(prior.receipt)) as T;
      }
      const receipt = run();
      this.write("INSERT INTO scoped_requests VALUES(?,?,?,?)", actor, key, fingerprint, encode(receipt));
      return receipt;
    });
  }
}
