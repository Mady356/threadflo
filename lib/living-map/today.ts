import { atlas } from "./atlas";
import type { FeedEntry, FeedKind } from "./founder-feed";
import { reviewRows, snapshot as savedReview, type ReviewFeed } from "./github-changes";
import { JOURNEYS, journeyByComponent } from "./journeys";

export type Update = {
  id: string; at: string; kind: FeedKind | "pull"; title: string; detail: string; href: string; state?: string;
};

const known = new Set(savedReview.requests.map(pr => pr.number));
const time = (value: string) => Date.parse(value) || 0;

/**
 * One newest-first list of what changed after the previous visit: the ledger entries
 * other people made and the pull requests GitHub reports as updated since then.
 * With no previous visit it is the latest ten.
 */
export function sinceLastVisit(entries: FeedEntry[], feed: ReviewFeed, visible: ReadonlySet<string>, since: string | null): Update[] {
  const pulls = reviewRows(feed, visible).map<Update>(row => ({
    id: "pr" + row.number, at: row.updatedAt, kind: "pull", state: row.state, title: "#" + row.number + " " + row.title,
    detail: ["Pull request", row.state, known.has(row.number) ? row.changes.join(" · ") || "Updated" : "New",
      (row.direct[0] ?? row.matches[0]).name].join(" · "),
    href: "https://github.com/Mady356/threadflo/pull/" + row.number,
  }));
  const all = [...entries.filter(entry => !entry.own && visible.has(entry.component)), ...pulls]
    .sort((a, b) => time(b.at) - time(a.at) || a.id.localeCompare(b.id));
  return since === null ? all.slice(0, 10) : all.filter(item => time(item.at) > time(since));
}

type Approved = Record<string, { assessment: { milestone: string | null } } | undefined>;

/** Items either founder touched most recently, then the App modules. At most four. */
export function nextUp(entries: Pick<FeedEntry, "at" | "component">[], visible: ReadonlySet<string>, approved: Approved) {
  const recent = [...entries].sort((a, b) => time(b.at) - time(a.at)).map(entry => entry.component);
  const modules = JOURNEYS.modules.kids.map(id => JOURNEYS[id].componentId);
  return [...new Set([...recent, ...modules])].filter(id => visible.has(id) && atlas[id] && journeyByComponent[id]).slice(0, 4)
    .map(id => ({ id, entry: journeyByComponent[id], recent: recent.includes(id),
      check: approved[id]?.assessment.milestone || atlas[id].next }));
}

export const searchGroups = ["Map", "Work", "Notes, decisions and evidence"] as const;
export type SearchItem = {
  id: string; group: typeof searchGroups[number]; title: string; detail: string; href: string;
  /** Searched but not shown, such as a goal. */
  more?: string;
};

/** Every word must appear somewhere in the item. A match in the name ranks first. */
export function searchHq(items: SearchItem[], query: string, limit = 6) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const hits = items.flatMap(item => {
    const title = item.title.toLowerCase();
    const rest = (item.detail + " " + (item.more ?? "")).toLowerCase();
    if (!words.every(word => title.includes(word) || rest.includes(word))) return [];
    return [{ item, rank: title.startsWith(words[0]) ? 0 : words.every(word => title.includes(word)) ? 1 : 2 }];
  });
  return searchGroups.flatMap(group => {
    const found = hits.filter(hit => hit.item.group === group).sort((a, b) => a.rank - b.rank).slice(0, limit).map(hit => hit.item);
    return found.length ? [{ group, items: found }] : [];
  });
}
