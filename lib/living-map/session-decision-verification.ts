import { authorityMode, refreshBrainIndex, verifyPinnedDecisions } from "./decision-authority";
import { verifiedAssessment } from "./assessment-revision";
import { SharedKnowledge } from "./shared-knowledge";
import type { SessionContext } from "./scoped-session";

export async function updateBrainIndex(store: SharedKnowledge) {
  const previous = store.brainIndex()?.observedAt ?? null;
  const projection = await refreshBrainIndex();
  store.transaction(() => store.saveBrainIndex(projection, previous));
  return projection;
}

export async function verifySessionDecisions(store: SharedKnowledge, root: string | null, pinned: SessionContext) {
  const legacy = pinned.decisions.filter(item => item.indexed);
  if (legacy.length) {
    if (!root) throw new Error("decision_changed");
    const index = await updateBrainIndex(store);
    if (legacy.some(item => !index.records.some(record => record.id === item.id &&
      record.authority?.revision === item.authority?.revision))) throw new Error("decision_changed");
  }
  const synced = pinned.decisions.filter(item => !item.indexed).map(item => {
    const current = store.decision(item.id);
    if (!current || current.status !== "approved" || current.authority?.revision !== item.authority?.revision)
      throw new Error("decision_changed");
    return current;
  });
  const external = synced.filter(decision => {
    if (!decision.assessment) return true;
    if (!verifiedAssessment(decision, authorityMode() === "fixture")) throw new Error("decision_changed");
    return false;
  });
  if (external.length) {
    if (!root) throw new Error("decision_changed");
    await verifyPinnedDecisions(root, external);
  }
}
