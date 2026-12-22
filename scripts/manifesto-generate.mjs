// Manifestos for the Living Map (docs/manifesto/README.md explains them).
//
//   node --import tsx scripts/manifesto-generate.mjs           write missing drafts, refresh untouched drafts, write the bundle
//   node --import tsx scripts/manifesto-generate.mjs --check   change nothing; fail when a file or the bundle is missing or out of date
//
// Deterministic, no model calls: a draft is copied from lib/living-map (atlas, journeys, graph). A file is never
// overwritten once its status is `approved` or its body was edited (its body no longer matches its stored revision).
// docs/manifesto/README.md, the Threadflo manifesto, is written by people and only bundled here.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { atlas, childrenOf, ROOT_ID, trail } from "../lib/living-map/atlas.ts";
import { journeyByComponent, journeyParents } from "../lib/living-map/journeys.ts";
import { GRAPH_NODES } from "../lib/living-map/graph.ts";
import { manifestoId, manifestoPath, NO_CRITERIA, parseManifesto, ROOT_MANIFESTO, splitManifesto } from "../lib/living-map/manifesto.ts";
import { bodyRevision } from "../lib/living-map/manifesto-revision.ts";

export const bundlePath = "lib/living-map/manifesto-bundle.json";
const banner = /^> Draft generated from the Living Map on (\d{4}-\d{2}-\d{2})\. Not founder-approved\.$/m;
const nodes = new Map(GRAPH_NODES.map(node => [node.id, node]));
// The five parts and what each holds, as docs/architecture/hq-one-hq.md states them.
const parts = {
  modules: ["App", "what a shop can do"],
  intelligence: ["Intelligence", "what the business data and outside evidence can explain"],
  agents: ["Agents", "what proposes or acts for a staff member"],
  tech: ["Technologies", "what Threadflo built and runs underneath"],
  integrations: ["Integrations", "someone else's system that can break without a Threadflo change"],
};
const line = text => String(text).replace(/\s+/g, " ").trim();

/** The part an item sits in: its own journey's top ancestor, else the nearest atlas ancestor that has one. */
export function partOf(id) {
  for (const key of trail(id).reverse()) {
    let journey = journeyByComponent[key]?.id;
    while (journey && journeyParents[journey]) journey = journeyParents[journey];
    if (journey && parts[journey]) return parts[journey];
  }
  return parts.modules;
}

/** The first draft of one item's manifesto. The same inputs always give the same text. */
export function draft(id, date) {
  const entry = atlas[id], node = nodes.get(id), journey = journeyByComponent[id];
  const [part, holds] = partOf(id);
  const goal = journey ? journey.goal : entry.goal;
  const purpose = [goal ?? "No goal written yet. Only a founder writes one.", entry.overview]
    .map(line).filter((text, index, all) => text && all.indexOf(text) === index).join(" ");
  const check = journey?.check ?? entry.next;
  const kids = childrenOf(id).map(key => atlas[key].name);
  const evidence = [
    `Living Map review (\`lib/living-map/atlas.ts\`): ${line(entry.proof)}`,
    `Code status (\`lib/living-map/graph.ts\`): ${node.status}.${node.gap ? " Gap recorded: " + line(node.gap) : ""}`,
    ...(entry.connection ?? []).map(([label, value]) => `Connection, ${line(label)}: ${line(value)}`),
  ];
  const body = [
    `> Draft generated from the Living Map on ${date}. Not founder-approved.`,
    "## Purpose", purpose,
    "## Who it serves",
    `Shop owners and their staff. This item is in ${part}: ${holds}. No more specific audience is written yet.`,
    "## Done means",
    entry.goal !== null && entry.criteria.length ? entry.criteria.map((text, index) => `${index + 1}. D${index + 1}: ${line(text)}`).join("\n") : NO_CRITERIA,
    "## How to check",
    line(check) + (line(entry.next) !== line(check) ? "\n\nNext check recorded in the Living Map: " + line(entry.next) : ""),
    "## Out of scope",
    kids.length ? "Each of these has its own manifesto and is judged there: " + kids.join(", ") + "." : "Nothing is written yet.",
    "## Evidence so far", evidence.map(text => `- ${date} · ${text}`).join("\n"),
  ].join("\n\n") + "\n";
  return ["---", `id: ${id}`, `name: ${line(entry.name)}`, `part: ${part}`, `parent: ${entry.parent ?? "none"}`, "status: draft",
    `revision: ${bodyRevision(body)}`, "---", body].join("\n");
}

const today = () => new Date().toISOString().slice(0, 10);
const read = path => existsSync(path) ? readFileSync(path, "utf8") : null;
function markdown(dir) {
  return existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap(item =>
    item.isDirectory() ? markdown(join(dir, item.name)) : item.name.endsWith(".md") ? [join(dir, item.name)] : []) : [];
}

/**
 * What a run would do, without touching a file: every write it would make, and every problem it found.
 * @param {{ root?: string, date?: string }} [options]
 */
export function plan({ root = ".", date } = {}) {
  const writes = [], problems = [], kept = [], files = {};
  for (const id of Object.keys(atlas).sort()) {
    const path = manifestoPath(id);
    if (!path) { problems.push(id + " has no manifesto path"); continue; }
    let text = read(join(root, path));
    if (id === ROOT_ID) { if (text === null) { problems.push(path + " is missing: the Threadflo manifesto is written by people"); continue; } }
    else {
      const split = text === null ? null : splitManifesto(text);
      // Untouched: still a draft, and its body is still what the generator stored.
      const untouched = split && split.front.status === "draft" && split.front.revision === bodyRevision(split.body);
      if (text === null || untouched) {
        const next = draft(id, date ?? (text && banner.exec(text)?.[1]) ?? today());
        if (next !== text) writes.push({ path, text: next });
        text = next;
      } else kept.push(path);
    }
    const parsed = parseManifesto(text);
    if (parsed.problems.length || parsed.manifesto?.id !== id) problems.push(path + ": " + (parsed.problems.join(" ") || "id does not match its path"));
    files[id] = { path, revision: bodyRevision(splitManifesto(text)?.body ?? ""), text };
  }
  for (const file of markdown(join(root, "docs/manifesto"))) {
    const path = file.slice(root === "." ? 0 : root.length + 1).replace(/^\.\//, "");
    const id = manifestoId(path);
    if (!id || !atlas[id]) problems.push(path + " does not belong to a registered map item");
  }
  const bundle = JSON.stringify(files, null, 1) + "\n";
  if (read(join(root, bundlePath)) !== bundle) writes.push({ path: bundlePath, text: bundle });
  return { writes, problems, kept, count: Object.keys(files).length };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes("--check");
  const at = process.argv.indexOf("--date");
  const date = at > 0 ? process.argv[at + 1] : undefined;
  if (date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw Error("--date takes YYYY-MM-DD");
  const { writes, problems, kept, count } = plan({ date });
  if (check) for (const write of writes) problems.push(write.path + " is missing or out of date: run `npm run manifesto`");
  else for (const { path, text } of writes) { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); }
  console.log(`${count} manifestos · ${kept.length} edited or approved and left alone · ${check ? "check only" : writes.length + " files written"}`);
  if (problems.length) { console.error(problems.join("\n")); process.exit(1); }
}
