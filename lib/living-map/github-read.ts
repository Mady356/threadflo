import { createHash } from "node:crypto";

export type GitHubPull = {
  number: number; state: "Draft" | "Merged" | "Closed" | "Open"; head: string; updatedAt: string;
};
export type GitHubResult = {
  source: "github" | "stale" | "snapshot" | "unavailable";
  checkedAt: string | null;
  tracked: GitHubPull[];
  // Repository paths are for server-side matching only. Never serialize this result to the browser.
  recent: (GitHubPull & { paths: string[]; truncated: boolean; basedOn?: number })[];
};

type Options = { token?: () => string | undefined; now?: () => number; fetch?: typeof fetch };
type Cache = {
  fingerprint: string; retryAt: number; expires: number;
  value?: GitHubResult; pending?: Promise<GitHubResult>;
};
const minute = 60_000;
const byteLimit = 2 * 1024 * 1024;
/** Recent pull requests are read newest-updated first, in pages, up to a fixed bound. */
export const RECENT_PAGE = 50;
export const RECENT_LIMIT = 100;

function check(condition: unknown): asserts condition {
  if (!condition) throw new Error("github_read_unavailable");
}

function record(value: unknown): Record<string, unknown> {
  check(value && typeof value === "object" && !Array.isArray(value));
  return value as Record<string, unknown>;
}

function validNumber(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n > 0 && n <= 2_147_483_647;
}

const fields = "number state isDraft headRefOid updatedAt isCrossRepository";
const recentPage = (after: string) => `recent: pullRequests(first: ${RECENT_PAGE}${after}, orderBy: { field: UPDATED_AT, direction: DESC }) {
        nodes { ${fields} baseRefName files(first: 100) { nodes { path } pageInfo { hasNextPage } } }
        pageInfo { hasNextPage endCursor }
      }`;
function query(ids: number[]) {
  // Only integer literals from the server's reviewed list can enter this query.
  check(ids.length <= 100 && ids.every(validNumber));
  return JSON.stringify({ query: `query LivingMapReviews {
    repository(owner: "Mady356", name: "threadflo") {
      nameWithOwner
      ${ids.map(id => `p${id}: pullRequest(number: ${id}) { ${fields} headRefName }`).join("\n")}
      ${recentPage("")}
    }
  }` });
}
// Later pages carry GitHub's opaque cursor as a variable, never inside the query text.
const nextQuery = `query LivingMapRecent($after: String!) {
    repository(owner: "Mady356", name: "threadflo") {
      nameWithOwner
      ${recentPage(", after: $after")}
    }
  }`;

function pull(row: Record<string, unknown>): GitHubPull {
  const { number, state, headRefOid: head, isDraft, updatedAt } = row;
  check(validNumber(number) && typeof isDraft === "boolean");
  check(state === "OPEN" || state === "CLOSED" || state === "MERGED");
  check(typeof head === "string" && /^[0-9a-f]{40}$/.test(head));
  check(typeof updatedAt === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(updatedAt)
    && new Date(updatedAt).toISOString().slice(0, 19) === updatedAt.slice(0, 19));
  return { number, head, updatedAt,
    state: state === "MERGED" ? "Merged" : state === "CLOSED" ? "Closed" : isDraft ? "Draft" : "Open" };
}

function repository(payload: unknown) {
  const result = record(payload);
  check(result.errors === undefined || (Array.isArray(result.errors) && !result.errors.length));
  const repo = record(record(result.data).repository);
  check(repo.nameWithOwner === "Mady356/threadflo");
  return repo;
}

type Recent = GitHubResult["recent"][number];
type Page = { rows: Recent[]; next: string | null };

/**
 * One page of recent pull requests. On the first page a pinned row must agree with the
 * tracked read in the same response. A later page is a separate read, so a pinned row
 * there is dropped: the tracked reading already represents it.
 */
function parsePage(repo: Record<string, unknown>, tracked: GitHubPull[], branches: Map<string, number | null>, later = false): Page {
  const recent = record(repo.recent);
  const rows = recent.nodes;
  check(Array.isArray(rows) && rows.length <= RECENT_PAGE);
  const page = recent.pageInfo === undefined ? { hasNextPage: false, endCursor: null } : record(recent.pageInfo);
  check(typeof page.hasNextPage === "boolean");
  const next = page.hasNextPage ? page.endCursor : null;
  check(next === null || (typeof next === "string" && next.length > 0 && next.length <= 200 && !/\p{Cc}/u.test(next)));
  const parsed = rows.map(node => {
    const row = record(node);
    const item = pull(row);
    const pinned = tracked.find(p => p.number === item.number);
    check(later || !pinned || (item.state === pinned.state && item.head === pinned.head && item.updatedAt === pinned.updatedAt));
    const files = record(row.files);
    const truncated = record(files.pageInfo).hasNextPage;
    check(typeof truncated === "boolean" && Array.isArray(files.nodes) && files.nodes.length <= 100);
    const paths = files.nodes.map(file => {
      const { path } = record(file);
      check(typeof path === "string" && path.length <= 1024 && !path.includes("\\") &&
        !/\p{Cc}/u.test(path) && path.split("/").every(part => part && part !== "." && part !== ".."));
      return path;
    });
    const parent = !pinned && row.isCrossRepository === false && typeof row.baseRefName === "string"
      ? branches.get(row.baseRefName) : null;
    return { ...item, paths: [...new Set(paths)], truncated, ...(parent ? { basedOn: parent } : {}) };
  });
  check(new Set(parsed.map(p => p.number)).size === parsed.length);
  return { next: next as string | null,
    rows: later ? parsed.filter(p => !tracked.some(t => t.number === p.number)) : parsed };
}

function parse(payload: unknown, ids: number[]) {
  const repo = repository(payload);
  // A stack hints at related work only for an unambiguous, same-repository
  // branch. Never forward branch names, which may contain unrelated details.
  const branches = new Map<string, number | null>();
  const tracked = ids.map(id => {
    const raw = record(repo["p" + id]);
    const item = pull(raw);
    if (raw.isCrossRepository === false && typeof raw.headRefName === "string" && raw.headRefName &&
        (item.state === "Open" || item.state === "Draft")) {
      branches.set(raw.headRefName, branches.has(raw.headRefName) ? null : id);
    }
    check(item.number === id);
    return item;
  });
  return { tracked, branches, page: parsePage(repo, tracked, branches) };
}

async function readJson(response: Response): Promise<unknown> {
  if (!response.ok || Number(response.headers.get("content-length")) > byteLimit) {
    await response.body?.cancel();
    throw new Error("github_read_unavailable");
  }
  check(response.body);
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "", bytes = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return JSON.parse(text + decoder.decode());
      bytes += chunk.value.byteLength;
      check(bytes <= byteLimit);
      text += decoder.decode(chunk.value, { stream: true });
    }
  } finally {
    await reader.cancel();
  }
}

function rateLimit(headers: Headers, now: number) {
  const retry = headers.get("retry-after");
  const retryAt = retry && (/^\d+$/.test(retry) ? now + Number(retry) * 1000 : Date.parse(retry));
  const reset = headers.get("x-ratelimit-remaining") === "0" ? Number(headers.get("x-ratelimit-reset")) * 1000 : 0;
  return Math.max(Number(retryAt) || 0, reset || 0);
}

const empty = (source: "snapshot" | "unavailable"): GitHubResult =>
  ({ source, checkedAt: null, tracked: [], recent: [] });

/** Instantiate once in a server module. A refresh never bypasses rate limits or an in-flight request. */
export function createGitHubReader(numbers: number[], options: Options = {}) {
  const ids = [...new Set(numbers)];
  const body = query(ids);
  const now = options.now ?? Date.now;
  const getToken = options.token ?? (() => process.env.THREADFLO_MAP_GITHUB_TOKEN);
  let cache: Cache | undefined;

  async function post(slot: Cache, token: string, payload: string) {
    const response = await (options.fetch ?? fetch)("https://api.github.com/graphql", {
      method: "POST", body: payload, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8_000),
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", Accept: "application/json",
        "User-Agent": "Threadflo-Living-Map" },
    });
    slot.retryAt = Math.max(slot.retryAt, rateLimit(response.headers, now()));
    return readJson(response);
  }

  async function load(slot: Cache, token: string): Promise<GitHubResult> {
    try {
      slot.retryAt = 0;
      const { tracked, branches, page } = parse(await post(slot, token, body), ids);
      const recent = [...page.rows];
      // Page further back only while GitHub says there is more, up to a fixed number of reads.
      for (let next = page.next, reads = 1; next && reads < RECENT_LIMIT / RECENT_PAGE; reads++) {
        const more = parsePage(repository(await post(slot, token, JSON.stringify({ query: nextQuery, variables: { after: next } }))), tracked, branches, true);
        recent.push(...more.rows);
        next = more.next;
      }
      // An update between pages can move a pull request; keep its first, newest reading.
      const seen = new Set<number>();
      const rows = recent.filter(p => !seen.has(p.number) && Boolean(seen.add(p.number))).slice(0, RECENT_LIMIT);
      const at = now();
      slot.expires = at + 5 * minute;
      return { tracked, recent: rows, source: "github", checkedAt: new Date(at).toISOString() };
    } catch {
      slot.expires = 0;
      return slot.value?.checkedAt ? { ...slot.value, source: "stale" } : empty("unavailable");
    } finally {
      slot.retryAt = Math.max(slot.retryAt, now() + minute);
    }
  }

  return async (refresh = false): Promise<GitHubResult> => {
    let token: string | undefined;
    try { token = getToken()?.trim(); }
    catch { cache = undefined; return empty("unavailable"); }
    if (!token) { cache = undefined; return empty("snapshot"); }
    const fingerprint = createHash("sha256").update(token).digest("hex");
    if (cache?.fingerprint !== fingerprint) cache = { fingerprint, retryAt: 0, expires: 0 };
    const slot = cache;
    const at = now();
    if (!slot.pending && slot.value && (at < slot.retryAt || (!refresh && at < slot.expires))) {
      return structuredClone(slot.value);
    }
    slot.pending ??= load(slot, token).then(result => {
      slot.value = result;
      slot.pending = undefined;
      return result;
    });
    return structuredClone(await slot.pending);
  };
}
