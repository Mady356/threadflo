import type { ComponentNote, NoteLinks, NoteStatus, NoteVersion } from "./component-workspace";
import { getNode } from "./graph";
import { Store } from "@/scripts/engineering-control-plane/store.mjs";

const noteId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const goalId = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const findingId = /^TF-[A-Z]?\d{2}$/;
const statuses: readonly NoteStatus[] = ["open", "resolved", "archived"];

export function validNoteId(value: unknown): value is string {
  return typeof value === "string" && noteId.test(value);
}

type Change = { id: string; component: string; expectedVersion: number; text: string; status: NoteStatus; links: NoteLinks };
const fields = (o: unknown, keys: string[]): o is Record<string, unknown> =>
  Boolean(o && typeof o === "object" && !Array.isArray(o) && Object.keys(o).every(key => keys.includes(key)));

export function noteChange(value: unknown): Change {
  if (!fields(value, ["id", "component", "expectedVersion", "text", "status", "links"]) ||
      !validNoteId(value.id) || typeof value.component !== "string" || !getNode(value.component) ||
      typeof value.expectedVersion !== "number" || !Number.isSafeInteger(value.expectedVersion) || value.expectedVersion < 0 ||
      typeof value.text !== "string" || !value.text.trim() || value.text.length > 2000 ||
      !statuses.some(status => status === value.status) || (value.expectedVersion === 0 && value.status !== "open") ||
      !fields(value.links, ["finding", "goal"])) throw new Error("invalid_note");
  const { finding, goal } = value.links;
  if ((finding !== undefined && (typeof finding !== "string" || !findingId.test(finding))) ||
      (goal !== undefined && (typeof goal !== "string" || !goalId.test(goal)))) throw new Error("invalid_note");
  return { id: value.id, component: value.component, expectedVersion: value.expectedVersion, text: value.text.trim(),
    status: value.status as NoteStatus, links: { ...(finding ? { finding } : {}), ...(goal ? { goal } : {}) } };
}

type NoteRow = Omit<ComponentNote, "links"> & { links: string };
type VersionRow = Omit<NoteVersion, "links"> & { links: string };
const fromRow = <T extends NoteRow | VersionRow>(row: T) => ({ ...row, links: JSON.parse(row.links) as NoteLinks });

export class ComponentNotes extends Store {
  constructor(filename: string) {
    super(filename);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS component_notes (
        id TEXT PRIMARY KEY, component TEXT NOT NULL, createdAt TEXT NOT NULL, createdBy TEXT NOT NULL, version INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS component_notes_by_component ON component_notes(component, createdAt, id);
      CREATE TABLE IF NOT EXISTS component_note_versions (
        id TEXT NOT NULL REFERENCES component_notes(id), version INTEGER NOT NULL, author TEXT NOT NULL, updatedAt TEXT NOT NULL,
        text TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('open','resolved','archived')), links TEXT NOT NULL,
        PRIMARY KEY(id,version)
      );
    `);
  }

  note(component: string, id: string): ComponentNote | null {
    const row = this.one(`SELECT n.*, v.author,v.updatedAt,v.text,v.status,v.links
      FROM component_notes n JOIN component_note_versions v ON v.id=n.id AND v.version=n.version
      WHERE n.component=? AND n.id=?`, component, id) as NoteRow | undefined;
    return row ? fromRow(row) : null;
  }

  notes(component: string) {
    const rows = this.all(`SELECT n.*,v.author,v.updatedAt,v.text,v.status,v.links
      FROM component_notes n JOIN component_note_versions v ON v.id=n.id AND v.version=n.version
      WHERE n.component=? ORDER BY n.createdAt DESC,n.id DESC LIMIT 51`, component) as NoteRow[];
    return { notes: rows.slice(0, 50).map(fromRow), more: rows.length > 50 };
  }

  history(component: string, id: string, before = Number.MAX_SAFE_INTEGER) {
    const rows = this.all(`SELECT v.version,v.author,v.updatedAt,v.text,v.status,v.links
      FROM component_notes n JOIN component_note_versions v ON v.id=n.id WHERE n.component=? AND n.id=? AND v.version<?
      ORDER BY v.version DESC LIMIT 21`, component, id, before) as VersionRow[];
    return { versions: rows.slice(0, 20).map(fromRow), before: rows.length > 20 ? rows[19].version : null };
  }

  save(author: string, change: Change, transactional = true): { note: ComponentNote | null; conflict: boolean } {
    const write = () => {
      const current = this.note(change.component, change.id);
      const links = JSON.stringify(change.links);
      if (change.expectedVersion === 0 && current?.version === 1 && current.createdBy === author &&
          current.text === change.text && current.status === change.status && JSON.stringify(current.links) === links) {
        return { note: current, conflict: false };
      }
      if ((current?.version ?? 0) !== change.expectedVersion ||
          (!current && this.one("SELECT id FROM component_notes WHERE id=?", change.id))) return { note: current, conflict: true };
      const now = new Date().toISOString();
      const version = change.expectedVersion + 1;
      if (!current) this.write("INSERT INTO component_notes VALUES(?,?,?,?,?)", change.id, change.component, now, author, version);
      else this.write("UPDATE component_notes SET version=? WHERE id=?", version, change.id);
      this.write("INSERT INTO component_note_versions VALUES(?,?,?,?,?,?,?)",
        change.id, version, author, now, change.text, change.status, links);
      return { note: this.note(change.component, change.id), conflict: false };
    };
    return transactional ? this.transaction(write) : write();
  }
}
