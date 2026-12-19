import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { decisionChapter as brain, decisionPrefix as prefix, decisionSection as heading, decisionTab, readDecisionDocument } from "./brain-document";
import { projectBrainDecisions } from "./brain-index";
import type { Decision } from "./scoped-session";

const limit = 4 * 1024 * 1024;
type Authority = NonNullable<Decision["authority"]> & { mode: "brain" | "fixture" };
type DocumentRead = { revision: string; lines: string[]; insertAt: number; sectionReady?: boolean };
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
      process.env.THREADFLO_BRAIN_TAB === decisionTab) return "brain";
  return "unconfigured";
}

function checkEntry(document: DocumentRead, expected: Entry) {
  if (document.sectionReady === false || document.lines.filter(line => line.trimEnd() === heading).length !== 1) throw new Error("brain_section_required");
  const lines = document.lines.slice(document.lines.findIndex(line => line.trimEnd() === heading) + 1).filter(line => line.startsWith(prefix));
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
  if (response.status === 401) throw new Error("brain_sign_in_required");
  if (response.status === 403) throw new Error("brain_permission_denied");
  if (response.status === 429) throw new Error("brain_temporarily_unavailable");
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

const namespace = "https://docs.googleapis.com/v1/documents/" + brain;
const documentQuery = "?includeTabsContent=true&suggestionsViewMode=PREVIEW_WITHOUT_SUGGESTIONS";
function docsRequest(token: string, path: string, options: RequestInit = {}) {
  return fetch(namespace + path, { ...options, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(6000),
    headers: { authorization: "Bearer " + token, "content-type": "application/json" } });
}

export function canRefreshBrainIndex() {
  return Boolean(process.env.THREADFLO_BRAIN_READ_TOKEN || authorityMode() === "brain");
}

export async function refreshBrainIndex() {
  const token = process.env.THREADFLO_BRAIN_READ_TOKEN ?? (authorityMode() === "brain" ? process.env.THREADFLO_BRAIN_EDITOR_TOKEN : undefined);
  if (!token) throw new Error("brain_connector_unconfigured");
  const doc = await boundedJson(await docsRequest(token, documentQuery));
  return projectBrainDecisions(readDecisionDocument(doc), "direct");
}

function googleDocs(token: string, tabId: string): AuthorityStore {
  const request = (path: string, options: RequestInit = {}) => docsRequest(token, path, options);
  return {
    async read() {
      return readDecisionDocument(await boundedJson(await request(documentQuery)), tabId);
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
  if (mode === "brain" && (!decision.writeAuthorization ||
      decision.writeAuthorization.approvedVersion !== decision.approval?.version))
    throw new Error("brain_write_authorization_required");
  return { mode, reference, revision: await synchronize(store, decision) };
}

export async function verifyPinnedDecisions(root: string, decisions: Decision[]) {
  if (!decisions.length) return;
  const mode = authorityMode() === "fixture" ? "fixture" : "brain";
  const token = process.env.THREADFLO_BRAIN_READ_TOKEN ??
    (authorityMode() === "brain" ? process.env.THREADFLO_BRAIN_EDITOR_TOKEN : undefined);
  if (mode === "brain" && !token) throw new Error("brain_connector_unconfigured");
  const store = mode === "fixture" ? localFixture(root) : googleDocs(token!, decisionTab);
  const document = await store.read();
  for (const decision of decisions) {
    if (decision.authority?.mode !== mode || !checkEntry(document, decisionEntry(decision)) ||
        document.lines.some(line => line.startsWith(prefix) && (JSON.parse(line.slice(prefix.length)) as Entry).previous?.id === decision.id))
      throw new Error("decision_changed");
  }
}
