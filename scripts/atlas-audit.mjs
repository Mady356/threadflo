// Run from the repository root with node --import tsx scripts/atlas-audit.mjs.
// --manifest paths.json accepts an offline array of tracked tree paths.
// --write-routes regenerates the path manifest from tracked files. Stage new routes first.
// --details includes individual page, handler and state inventories.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { GRAPH_NODES, GRAPH_EDGES, validateGraph } from "../lib/living-map/graph.ts";
import { atlas, ROOT_ID, trail } from "../lib/living-map/atlas.ts";
import { designFolder, designRevision, hasDesign, projectDesigns, projectRoutes, routeFiles } from "../lib/living-map/atlas-index.ts";

const { values } = parseArgs({ options: { manifest: { type: "string" }, details: { type: "boolean" }, "write-routes": { type: "boolean" } } });
const read = path => JSON.parse(readFileSync(path, "utf8"));
const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 32 * 1024 ** 2, stdio: ["ignore", "pipe", "pipe"] });
const gitPaths = (...args) => git(...args).split("\0").filter(Boolean);
const paths = values.manifest ? read(values.manifest) : gitPaths("ls-files", "-z");
if (!Array.isArray(paths) || paths.some(file => typeof file !== "string")) throw Error("Invalid repository manifest.");
const tracked = new Set(paths);
if (!values.manifest) for (const file of gitPaths("ls-files", "--deleted", "-z")) tracked.delete(file);
const known = new Set(tracked);
for (const file of tracked) {
  let end = file.lastIndexOf("/");
  while (end > 0) { known.add(file.slice(0, end)); end = file.lastIndexOf("/", end - 1); }
}

const registry = read(designFolder + "state-registry.json").states;
const index = projectDesigns(registry, read(designFolder + "figma-inventory.json"));
const problems = validateGraph().map(problem => JSON.stringify(problem));
const graphIds = new Set(GRAPH_NODES.map(node => node.id));
const designIds = new Set(index.rows.map(row => row.id));
const references = new Set();
const components = Object.entries(atlas);
for (const node of GRAPH_NODES) {
  for (const path of Object.values(node.evidence).flat()) {
    references.add(path);
    if (!known.has(path)) problems.push(node.id + " missing " + path);
  }
}
for (const [id, entry] of components) {
  if (trail(id)[0] !== ROOT_ID) problems.push(id + " disconnected from the atlas root");
  if (!graphIds.has(id)) problems.push("Unknown component " + id);
  for (const frame of entry.frames) {
    if (!designIds.has(frame.replace("-", ":"))) problems.push(id + " missing frame " + frame);
  }
  for (const family of entry.families) {
    if (!Number.isInteger(family) || !index.families[family]) problems.push(id + " missing family " + family);
  }
}

for (const row of registry) {
  for (const path of [row.reference, ...row.actual.map(capture => capture.file)]) {
    if (!tracked.has(designFolder + path)) problems.push(row.node + " missing " + path);
  }
}

const manifest = "lib/living-map/atlas-routes.json";
const files = routeFiles(tracked);
if (values["write-routes"]) {
  if (problems.length || !files.length) throw new Error("Resolve audit errors before refreshing the manifest.");
  writeFileSync(manifest, JSON.stringify(files, null, 2) + "\n");
} else if (JSON.stringify(files) !== JSON.stringify(read(manifest))) {
  problems.push("Page and handler paths changed. Stage routes, then run node --import tsx scripts/atlas-audit.mjs --write-routes.");
}
const routes = projectRoutes(files, registry);
const unlinked = index.rows.filter(row => !components.some(([, entry]) => hasDesign(entry, row)));
const orphanIds = [...graphIds].filter(id => id !== ROOT_ID && !GRAPH_EDGES.some(edge => edge.from === id || edge.to === id));
const counts = values => Object.fromEntries([...new Set(values)].sort().map(key => [key, values.filter(v => v === key).length]));
let changedEvidence = null;
if (!values.manifest) {
  // Shallow clones can lack this revision. Preserve unknown freshness in that case.
  try {
    const changed = gitPaths("diff", "--name-only", "-z", designRevision, "--");
    changedEvidence = [...references].filter(path => changed.some(file => file === path || file.startsWith(path + "/"))).sort();
  } catch { changedEvidence = null; }
}
const stateLinks = index.rows.map(row => ({ id: row.id, family: index.families[row.family],
  components: components.filter(([, entry]) => hasDesign(entry, row)).map(([id]) => id) }));
const report = {
  input: values.manifest ? "offline manifest" : "tracked checkout",
  sourceRevision: values.manifest ? null : git("rev-parse", "HEAD").trim(),
  reviewBaseline: designRevision,
  scope: "Static source paths and historical review only. A matching URL does not establish current visual parity or deployment.",
  graph: { nodes: graphIds.size, edges: GRAPH_EDGES.length, statuses: counts(GRAPH_NODES.map(node => node.status)),
    evidencePaths: references.size, changedEvidence, orphanIds,
    registeredGoals: components.filter(([, entry]) => !entry.proposed && entry.goal?.trim()).length,
    withoutGoalText: components.filter(([, entry]) => !entry.goal?.trim()).map(([id]) => id),
    withoutAtlasEntry: [...graphIds].filter(id => !atlas[id]) },
  application: { files: counts(routes.map(row => row.kind)),
    pageFiles: routes.filter(row => row.kind !== "api" && row.kind !== "handler").length,
    directPagesWithHistoricalPath: routes.filter(row => row.kind === "page" && row.frames.length).length },
  designs: { frames: index.rows.length, families: index.families.length, captures: index.rows.flatMap(row => row.captures).length,
    areas: counts(index.rows.map(row => row.area)), readiness: counts(index.rows.map(row => row.readiness)),
    unlinked: unlinked.length, unlinkedByFamily: counts(unlinked.map(row => index.families[row.family])) },
  problems,
  ...(values.details ? { routes, stateLinks } : {}),
};
console.log(JSON.stringify(report, null, 2));
if (problems.length) process.exitCode = 1;
