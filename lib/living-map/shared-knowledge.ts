import type { BrainIndex } from "./brain-index";
import { createHash } from "node:crypto";
import { ComponentNotes } from "./component-notes";
import type { Decision, ScopedSession, SessionActivity } from "./scoped-session";

const encode = JSON.stringify;
const decode = <T>(row: unknown): T => JSON.parse((row as { record: string }).record);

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
    `);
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

  saveSession(value: ScopedSession) {
    this.write("INSERT INTO scoped_sessions VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET updated=excluded.updated,record=excluded.record",
      value.id, value.updated, encode(value));
    this.write("INSERT INTO scoped_session_versions VALUES(?,?,?)", value.id, value.version, encode(value));
  }

  decision(id: string) {
    const row = this.one("SELECT record FROM scoped_decisions WHERE id=?", id);
    return row ? decode<Decision>(row) : null;
  }

  decisions(session: string) {
    return this.all(`SELECT record FROM scoped_decisions WHERE session=?
      ORDER BY json_extract(record, '$.updated') DESC,id LIMIT 41`, session).map(decode<Decision>);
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
