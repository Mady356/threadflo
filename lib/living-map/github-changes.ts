import raw from "./github-baseline.json";
import { GRAPH_NODES } from "./graph";
import type { GitHubPull, GitHubResult } from "./github-read";
import { JOURNEYS, journeyByComponent, type Journey } from "./journeys";
import { journeyPullRequests } from "./journey-links";

/** matches holds journey ids, and the component id of any matched item that has no journey. */
type CheckedPull = GitHubPull & { matches: string[]; basedOn?: number };
export type ReviewFeed = {
  source: GitHubResult["source"];
  checkedAt: string;
  scanned: number;
  limited: number;
  requests: CheckedPull[];
};

export const snapshot: ReviewFeed = { ...raw, source: "snapshot" } as ReviewFeed;
const entries = Object.values(JOURNEYS).filter(j => j.componentId);
const linked = new Map(entries.map(j => [j.id, journeyPullRequests(j)]));
// A saved file or branch match never promotes itself into a reviewed link.
const directIds = new Set(Array.from(linked.values()).flatMap(links =>
  links.filter(link => !link.inherited).map(link => link.number)));
export const trackedNumbers = Array.from(directIds).sort((a, b) => a - b);
const pins = new Map(snapshot.requests.filter(pr => directIds.has(pr.number)).map(pr => [pr.number, pr]));

/** The key a match is published under: the journey id, or the component id of an item without a journey. */
export const matchKey = (componentId: string) => journeyByComponent[componentId]?.id ?? componentId;

// Every evidence path an item declares (code, specs, tests, migrations), its
// planned paths on open pull requests and its journey's source file. A path
// names a file or a directory; a directory covers everything beneath it.
const owners = new Map<string, Set<string>>();
function own(path: string, key: string) {
  const clean = path.replace(/\/+$/, "");
  if (!clean) return;
  if (!owners.has(clean)) owners.set(clean, new Set());
  owners.get(clean)!.add(key);
}
for (const node of GRAPH_NODES) {
  const key = matchKey(node.id);
  for (const path of Object.values(node.evidence).flat()) own(path, key);
  for (const plan of node.planned ?? []) for (const path of plan.paths) own(path, key);
}
for (const entry of entries) if (/^(app|components|lib)\/.+\.[jt]sx?$/.test(entry.source)) own(entry.source, entry.id);

/** A file claimed by more items than this is shared plumbing and cannot establish a match. */
export const SHARED_PATH_LIMIT = 3;

/** The items one changed file belongs to: the most specific declared path wins. */
export function pathOwners(file: string): string[] {
  for (let path = file; path; path = path.slice(0, Math.max(0, path.lastIndexOf("/")))) {
    const found = owners.get(path);
    if (found) return found.size > SHARED_PATH_LIMIT ? [] : [...found];
    if (!path.includes("/")) break;
  }
  return [];
}

export function projectReviews(result: GitHubResult): ReviewFeed {
  if (!result.checkedAt || result.source === "snapshot" || result.source === "unavailable") {
    return { ...snapshot, source: result.source === "snapshot" ? "snapshot" : "unavailable" };
  }
  const requests = new Map<number, CheckedPull>();
  for (const p of result.tracked) {
    requests.set(p.number, { number: p.number, head: p.head, state: p.state, updatedAt: p.updatedAt, matches: [] });
  }
  for (const p of result.recent) {
    const matches = [...new Set(p.paths.flatMap(pathOwners))];
    // A stacked experiment can add new files without changing a screen.
    // Keep branch clues separate from curated links and ignore broad integration branches.
    let basedOn: number | undefined;
    if (!matches.length && p.basedOn && !requests.has(p.number)) {
      const owners = entries.filter(j => linked.get(j.id)?.some(link => link.number === p.basedOn && !link.inherited));
      if (owners.length === 1 && owners[0].id !== "modules") {
        matches.push(owners[0].id);
        basedOn = p.basedOn;
      }
    }
    // Only publish mapped IDs. Unrelated PRs, raw paths and provider responses stay server-side.
    if (matches.length) requests.set(p.number, {
      number: p.number, head: p.head, state: p.state, updatedAt: p.updatedAt, matches, ...(basedOn ? { basedOn } : {}),
    });
  }
  return { source: result.source, checkedAt: result.checkedAt, scanned: result.recent.length,
    limited: result.recent.filter(pr => pr.truncated).length, requests: Array.from(requests.values()) };
}

export function changesFor(p: CheckedPull) {
  const before = pins.get(p.number);
  if (!before) return [];
  const changes: string[] = [];
  if (before.head !== p.head) changes.push("New revision");
  if (before.state !== p.state) changes.push(before.state + " → " + p.state);
  return changes;
}

export function componentReviews(entry: Journey, feed: ReviewFeed) {
  return (linked.get(entry.id) ?? []).map(link => {
    const row = feed.requests.find(pr => pr.number === link.number);
    return { ...link, state: row?.state ?? link.state,
      changes: row && !link.inherited ? changesFor(row) : [], head: row?.head };
  });
}

export function possibleLinks(entry: Journey, feed: ReviewFeed) {
  const known = linked.get(entry.id) ?? [];
  return feed.requests.filter(p => p.matches.includes(entry.id) && !known.some(link => link.number === p.number));
}

/** Possible links for any map item, including the ones without a journey. Curated links are excluded. */
export function itemPossibleLinks(componentId: string, feed: ReviewFeed) {
  const journey = journeyByComponent[componentId];
  if (journey) return possibleLinks(journey, feed);
  const curated = new Set(GRAPH_NODES.find(node => node.id === componentId)?.reviews ?? []);
  return feed.requests.filter(p => p.matches.includes(componentId) && !curated.has(p.number));
}

// Rank direct changes ahead of recent activity. Inherited references provide
// context in a child brief, never a reason to flag that child's assessment.
export function reviewRows(feed: ReviewFeed, visible: ReadonlySet<string>) {
  const scoped = entries.filter(j => visible.has(j.componentId));
  return feed.requests.flatMap(p => {
    const direct = scoped.filter(j => linked.get(j.id)?.some(link => link.number === p.number && !link.inherited));
    const matches = scoped.filter(j => p.matches.includes(j.id) && !linked.get(j.id)?.some(link => link.number === p.number));
    if (!direct.length && !matches.length) return [];
    const link = direct.length ? linked.get(direct[0].id)?.find(ref => ref.number === p.number) : null;
    return [{ ...p, direct, matches, changes: direct.length ? changesFor(p) : [],
      title: link?.title ?? (p.basedOn ? "Follow-up to #" + p.basedOn : "Possible link to " + matches[0].name) }];
  }).sort((a, b) => Number(!!b.changes.length) - Number(!!a.changes.length)
    || Date.parse(b.updatedAt) - Date.parse(a.updatedAt) || b.number - a.number);
}
