import { createHash } from "node:crypto";
import { decisionChapter, decisionTab, readDecisionDocument } from "./brain-document";
import type { ProvenDecision } from "./scoped-session";

const mappings = {
  "MAP-001": {
    heading: "h.6jwna11af462", status: "Decision status: working direction explicitly endorsed",
    wording: "Exact high-level decision: ", rationale: "Why: ", components: ["module:observability"],
  },
  "DEC-010": {
    heading: "h.oa04l4l8tqdr", status: "Accepted • Recorded 2 November 2026",
    wording: "Current rule: ", rationale: "Reason / replaces: ", components: ["module:observability"],
  },
} as const;
export const indexedDecisionId = (id: string) => Object.hasOwn(mappings, id);

export type BrainIndex = {
  observedAt: string; connection: "connector_capture" | "direct"; documentRevision: string; sectionReady: boolean;
  records: ProvenDecision[]; unavailable: string[];
};

export function projectBrainDecisions(doc: ReturnType<typeof readDecisionDocument>, connection: BrainIndex["connection"], observedAt = new Date().toISOString()): BrainIndex {
  const unavailable: string[] = [];
  const records = Object.entries(mappings).flatMap(([id, rule]): ProvenDecision[] => {
    const found = doc.paragraphs.flatMap((p, i) => p.heading === rule.heading && p.text.startsWith(id + " — ") ? [i] : []);
    const nearby = found.length === 1 ? doc.paragraphs.slice(found[0] + 1, found[0] + 7) : [];
    const next = nearby.findIndex(row => /^[A-Z]+-\d+ — /.test(row.text) && !row.text.startsWith(id + " — "));
    const section = nearby.slice(0, next === -1 ? nearby.length : next).filter(row => !row.suggested);
    const approval = section.find(row => row.text.startsWith(rule.status))?.text;
    const excerpt = section.find(row => row.text.includes(rule.wording))?.text.split(rule.wording)[1];
    const text = id === "MAP-001" ? excerpt?.match(/^.*?\.(?= The merchant-facing)/)?.[0] : excerpt;
    const reason = section.find(row => row.text.includes(rule.rationale))?.text.split(rule.rationale)[1];
    const rationale = id === "MAP-001" ? reason?.split(" New docs:")[0] : reason;
    if (!approval || !text || !rationale || [approval, text, rationale].some(value => value.length > 1800)) {
      unavailable.push(id);
      return [];
    }
    const components = [...rule.components];
    const revision = createHash("sha256").update(JSON.stringify({ id, title: doc.paragraphs[found[0]].text, approval, text, rationale })).digest("hex");
    return [{ id, text, rationale, criteria: [], components, previous: null, indexed: {
      title: doc.paragraphs[found[0]].text, approval, documentRevision: doc.revision,
      ...(id === "DEC-010" && rationale.startsWith("strengthens DEC-008") ? { predecessor: "DEC-008" } : {}),
    }, authority: { mode: "brain", reference: "https://docs.google.com/document/d/" + decisionChapter +
      "/edit?tab=" + decisionTab + "#heading=" + rule.heading, revision } }];
  });
  return { records, observedAt, connection, documentRevision: doc.revision, sectionReady: doc.sectionReady, unavailable };
}
