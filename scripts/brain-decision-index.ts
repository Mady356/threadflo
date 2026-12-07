import { readFileSync } from "node:fs";
import { readDecisionDocument } from "../lib/living-map/brain-document";
import { projectBrainDecisions } from "../lib/living-map/brain-index";
import { SharedKnowledge } from "../lib/living-map/shared-knowledge";
import { openState } from "./engineering-control-plane/local-state.mjs";

const [filename, action] = process.argv.slice(2);
if (!filename || !["--inspect", "--cache"].includes(action)) throw new Error("Supply a local connector export and --inspect or --cache.");
const raw = readFileSync(filename, "utf8");
if (Buffer.byteLength(raw) > 4 * 1024 * 1024) throw new Error("brain_document_too_large");
const read = readDecisionDocument(JSON.parse(raw));
const index = projectBrainDecisions(read, "connector_capture");
if (action === "--cache") {
  const root = process.env.THREADFLO_ENGINEERING_STATE_DIR;
  if (!root) throw new Error("A private local ledger is required.");
  const { store } = openState(root, SharedKnowledge);
  try { (store as SharedKnowledge).saveBrainIndex(index); }
  finally { store.close(); }
}
console.log(JSON.stringify({ observedAt: index.observedAt, sectionReady: index.sectionReady, tab: "t.0",
  decisions: index.records.map(({ id, components, authority }) => ({ id, components, revision: authority?.revision })),
  unavailable: index.unavailable }, null, 2));
