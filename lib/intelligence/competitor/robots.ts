/**
 * robots.txt for competitor collection.
 *
 * `politeEnv` wraps a SourceEnv so every request is checked against the
 * host's robots.txt first. A disallowed URL is never requested: the call
 * throws `RobotsDisallowed` and the URL is recorded, so a run can report
 * exactly what it did not read and why.
 *
 * Rules follow RFC 9309: the most specific matching user-agent group
 * applies (falling back to `*`), the longest matching path rule wins, and
 * Allow wins a tie. `*` and a trailing `$` are supported in paths.
 *
 * A robots.txt that answers 4xx means "no restrictions". Any other failure
 * (5xx, network) means the host is treated as fully disallowed for this run,
 * because the rules could not be read.
 */
import type { SourceEnv } from "./shopify-source";

export const ROBOTS_AGENT = "ThreadfloResearch";

type Rule = { allow: boolean; path: string };
export type RobotsRules = {
  /** "rules": parsed; "none": no robots.txt (unrestricted); "unreadable": treated as disallow all. */
  status: "rules" | "none" | "unreadable";
  group: string | null;
  rules: Rule[];
  crawl_delay_s: number | null;
};

export class RobotsDisallowed extends Error {
  constructor(public url: string, public rule: string) {
    super(`robots.txt disallows ${url} (${rule})`);
    this.name = "RobotsDisallowed";
  }
}

export function parseRobots(text: string, agent = ROBOTS_AGENT): RobotsRules {
  const groups: { agents: string[]; rules: Rule[]; delay: number | null }[] = [];
  let current: (typeof groups)[number] | null = null;
  let lastWasAgent = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2].trim();
    if (key === "user-agent") {
      if (!current || !lastWasAgent) groups.push((current = { agents: [], rules: [], delay: null }));
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!current) continue;
    if (key === "allow" || key === "disallow") {
      // An empty Disallow means "allow everything" and adds no rule.
      if (value) current.rules.push({ allow: key === "allow", path: value });
    } else if (key === "crawl-delay") {
      const n = Number(value);
      if (Number.isFinite(n) && n >= 0) current.delay = n;
    }
  }
  const a = agent.toLowerCase();
  const named = groups.filter((g) => g.agents.some((x) => x !== "*" && a.includes(x)));
  const chosen = named.length ? named : groups.filter((g) => g.agents.includes("*"));
  return {
    status: "rules",
    group: chosen.length ? (named.length ? chosen[0].agents.find((x) => x !== "*" && a.includes(x)) ?? null : "*") : null,
    rules: chosen.flatMap((g) => g.rules),
    crawl_delay_s: chosen.reduce<number | null>((d, g) => (g.delay === null ? d : Math.max(d ?? 0, g.delay)), null),
  };
}

function pattern(path: string): RegExp {
  const anchored = path.endsWith("$");
  const body = (anchored ? path.slice(0, -1) : path)
    .split("*")
    .map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${body}${anchored ? "$" : ""}`);
}

/** The decision for one URL, with the rule that made it. */
export function robotsDecision(rules: RobotsRules, url: string): { allowed: boolean; rule: string } {
  if (rules.status === "none") return { allowed: true, rule: "no robots.txt" };
  if (rules.status === "unreadable") return { allowed: false, rule: "robots.txt could not be read" };
  const u = new URL(url);
  const target = u.pathname + u.search;
  if (u.pathname === "/robots.txt") return { allowed: true, rule: "robots.txt itself" };
  let best: Rule | null = null;
  for (const r of rules.rules) {
    if (!pattern(r.path).test(target)) continue;
    if (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow && !best.allow)) best = r;
  }
  if (!best) return { allowed: true, rule: "no matching rule" };
  return { allowed: best.allow, rule: `${best.allow ? "Allow" : "Disallow"}: ${best.path}` };
}

export type RobotsLog = {
  agent: string;
  hosts: Record<string, { status: RobotsRules["status"]; group: string | null; crawl_delay_s: number | null; rules: number }>;
  skipped: { url: string; rule: string }[];
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Wrap an env so robots.txt is read once per host and enforced on every
 * request. `log` fills in as the run goes; store it with the run's output.
 * A Crawl-delay for the chosen group is honoured (capped at `maxDelayS`).
 */
export function politeEnv(env: SourceEnv, opts: { agent?: string; maxDelayS?: number } = {}): SourceEnv & { robots: RobotsLog } {
  const agent = opts.agent ?? ROBOTS_AGENT;
  const log: RobotsLog = { agent, hosts: {}, skipped: [] };
  const cache = new Map<string, Promise<RobotsRules>>();
  const rulesFor = (host: string) => {
    let p = cache.get(host);
    if (!p) {
      const url = `https://${host}/robots.txt`;
      env.onRequest?.(url);
      p = env
        .fetchText(url)
        .then((t) => parseRobots(t, agent))
        .catch((e): RobotsRules => {
          const gone = /^4\d\d\b/.test(String((e as Error)?.message ?? e));
          return { status: gone ? "none" : "unreadable", group: null, rules: [], crawl_delay_s: null };
        })
        .then((r) => {
          log.hosts[host] = { status: r.status, group: r.group, crawl_delay_s: r.crawl_delay_s, rules: r.rules.length };
          return r;
        });
      cache.set(host, p);
    }
    return p;
  };
  const check = async (url: string) => {
    const rules = await rulesFor(new URL(url).host);
    const d = robotsDecision(rules, url);
    if (!d.allowed) {
      if (!log.skipped.some((s) => s.url === url)) log.skipped.push({ url, rule: d.rule });
      throw new RobotsDisallowed(url, d.rule);
    }
    if (rules.crawl_delay_s) await sleep(Math.min(rules.crawl_delay_s, opts.maxDelayS ?? 10) * 1000);
  };
  return {
    ...env,
    fetchJSON: async (u) => (await check(u), env.fetchJSON(u)),
    fetchText: async (u) => (await check(u), env.fetchText(u)),
    robots: log,
  };
}
