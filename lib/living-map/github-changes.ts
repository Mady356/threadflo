import raw from "./github-baseline.json";
import type { GitHubPull, GitHubResult } from "./github-read";
import { JOURNEYS, type Journey } from "./journeys";
import { journeyPullRequests } from "./journey-links";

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

const paths = new Map<string, string>();
for (const entry of entries) {
  // Discovery is deliberately narrow. Shared screens, directories, numbers,
  // documentation and similar filenames cannot establish a component match.
  if (/^(app|components|lib)\/.+\.[jt]sx?$/.test(entry.source)) {
    paths.set(entry.source, paths.has(entry.source) ? "" : entry.id);
  }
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
    const matches = [...new Set(p.paths.map(name => paths.get(name)).filter((id): id is string => Boolean(id)))];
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
