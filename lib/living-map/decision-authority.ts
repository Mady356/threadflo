import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import type { Decision } from "./scoped-session";

const brain = "1BdZkSM-xQZrUFpFvNwiVzhQPin08TTl4g0dyTlxqffo";
const heading = "Threadflo Control Room decision records";
const prefix = "THREADFLO_DECISION_V1 ";
const limit = 4 * 1024 * 1024;
type Authority = Exclude<Decision["authority"], null>;
type DocumentRead = { revision: string; lines: string[]; insertAt: number };
type Entry = ReturnType<typeof decisionEntry>;
type AuthorityStore = {
  read(): Promise<DocumentRead>;
  append(before: DocumentRead, line: string): Promise<void>;
};

function decisionEntry(decision: Decision) {
  if (!decision.approval) throw new Error("approval_required");
  return { id: decision.id, wording: decision.text, rationale: decision.rationale, criteria: decision.criteria,
    components: decision.components, evidence: decision.evidence, discussion: decision.discussion,
    author: decision.author, previous: decision.previous, sources: decision.sources, approval: decision.approval };
}

export function authorityMode() {
  if (process.env.THREADFLO_BRAIN_MODE === "fixture") return "fixture";
  if (process.env.THREADFLO_BRAIN_MODE === "brain" && process.env.THREADFLO_BRAIN_EDITOR_TOKEN &&
      /^[\w.-]+$/.test(process.env.THREADFLO_BRAIN_TAB ?? "")) return "brain";
  return "unconfigured";
}

function checkEntry(document: DocumentRead, expected: Entry) {
  if (document.lines.filter(line => line === heading).length !== 1) throw new Error("brain_section_required");
  const lines = document.lines.slice(document.lines.indexOf(heading) + 1).filter(line => line.startsWith(prefix));
  const entries = lines.map(line => JSON.parse(line.slice(prefix.length)) as Entry);
  const same = entries.filter(entry => entry.id === expected.id);
  if (same.length === 1 && JSON.stringify(same[0]) === JSON.stringify(expected)) return true;
  if (same.length || (expected.previous && (entries.filter(entry => entry.id === expected.previous!.id).length !== 1 ||
      entries.some(entry => entry.previous?.id === expected.previous?.id)))) throw new Error("brain_decision_conflict");
  return false;
}

async function synchronize(store: AuthorityStore, decision: Decision) {
  const expected = decisionEntry(decision);
  const before = await store.read();
  if (checkEntry(before, expected)) return before.revision;
  let failure: unknown;
  try { await store.append(before, prefix + JSON.stringify(expected)); }
  catch (error) { failure = error; }
  const after = await store.read();
  if (!checkEntry(after, expected)) throw failure ?? new Error("brain_readback_missing");
  return after.revision;
}

async function boundedJson(response: Response) {
  if (!response.ok || !response.body) throw new Error("brain_access_failed");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) { await reader.cancel(); throw new Error("brain_document_too_large"); }
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } finally { reader.releaseLock(); }
}

type Tab = { tabProperties: { tabId: string }; childTabs?: Tab[];
  documentTab?: { body?: { content: { endIndex?: number; paragraph?: { elements: { textRun?: { content?: string } }[] } }[] } } };
function tabById(tabs: Tab[], id: string): Tab | undefined {
  for (const tab of tabs) {
    if (tab.tabProperties.tabId === id) return tab;
    const child = tabById(tab.childTabs ?? [], id);
    if (child) return child;
  }
}

function googleDocs(token: string, tabId: string): AuthorityStore {
  const base = "https://docs.googleapis.com/v1/documents/" + brain;
  const request = (path: string, options: RequestInit = {}) => fetch(base + path, {
    ...options, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(6000),
    headers: { authorization: "Bearer " + token, "content-type": "application/json" },
  });
  return {
    async read() {
      const doc = await boundedJson(await request("?includeTabsContent=true&suggestionsViewMode=PREVIEW_WITHOUT_SUGGESTIONS"));
      const content = tabById(doc.tabs ?? [], tabId)?.documentTab?.body?.content;
      const insertAt = (content?.at(-1)?.endIndex ?? 0) - 1;
      if (doc.documentId !== brain || typeof doc.revisionId !== "string" || !doc.revisionId || !content || insertAt < 1)
        throw new Error("brain_revision_unavailable");
      const lines = content.flatMap(item => item.paragraph
        ? [item.paragraph.elements.map(element => element.textRun?.content ?? "").join("").trimEnd()] : []);
      return { revision: doc.revisionId, lines, insertAt };
    },
    async append(before, line) {
      await boundedJson(await request(":batchUpdate", { method: "POST", body: JSON.stringify({
        writeControl: { requiredRevisionId: before.revision },
        requests: [{ insertText: { location: { tabId, index: before.insertAt }, text: "\n" + line + "\n" } }],
      }) }));
    },
  };
}

function localFixture(root: string): AuthorityStore {
  const path = join(root, "decision-authority.fixture");
  const read = () => {
    const raw = readFileSync(path, "utf8");
    if (raw.length > limit) throw new Error("brain_document_too_large");
    return { revision: createHash("sha256").update(raw).digest("hex"), lines: raw.trimEnd().split("\n"), insertAt: raw.length };
  };
  return {
    async read() { return read(); },
    async append(before, line) {
      if (read().revision !== before.revision) throw new Error("brain_decision_conflict");
      const temp = path + ".pending";
      writeFileSync(temp, before.lines.join("\n") + "\n" + line + "\n", { flag: "wx", mode: 0o600 });
      renameSync(temp, path);
    },
  };
}

function connectedAuthority(root: string): { mode: Authority["mode"]; store: AuthorityStore; reference: string | null } {
  const mode = authorityMode();
  if (mode === "fixture") return { mode, store: localFixture(root), reference: null };
  if (mode === "brain") {
    const tab = process.env.THREADFLO_BRAIN_TAB!;
    return { mode, store: googleDocs(process.env.THREADFLO_BRAIN_EDITOR_TOKEN!, tab),
      reference: "https://docs.google.com/document/d/" + brain + "/edit?tab=" + encodeURIComponent(tab) };
  }
  throw new Error("brain_connector_unconfigured");
}

export async function syncDecision(root: string, decision: Decision): Promise<Authority> {
  const { mode, store, reference } = connectedAuthority(root);
  if (decision.approval?.authority !== mode) throw new Error("brain_authority_mismatch");
  return { mode, reference, revision: await synchronize(store, decision) };
}

export async function verifyPinnedDecisions(root: string, decisions: Decision[]) {
  if (!decisions.length) return;
  const { mode, store } = connectedAuthority(root);
  const document = await store.read();
  for (const decision of decisions) {
    if (decision.authority?.mode !== mode || !checkEntry(document, decisionEntry(decision)) ||
        document.lines.some(line => line.startsWith(prefix) && (JSON.parse(line.slice(prefix.length)) as Entry).previous?.id === decision.id))
      throw new Error("decision_changed");
  }
}
