#!/usr/bin/env node
/**
 * Build a Stack Librarian snapshot from GitHub with read-only REST GET calls through `gh api`.
 *
 *   THREADFLO_HQ_AGENT_SNAPSHOT=1 node scripts/hq-agents/snapshot-github.mjs --repo owner/name [--limit 40] [--out file.json]
 *
 * Off by default: refuses unless THREADFLO_HQ_AGENT_SNAPSHOT is exactly "1".
 * Only `gh api --method GET repos/...` is ever invoked. No GraphQL, no `gh pr`, no write verbs.
 * The output is a local JSON file for scripts/hq-agents/analyze.ts; nothing is sent anywhere.
 * Tests drive buildSnapshot() with recorded fixture responses and never call GitHub.
 */
import { execFile } from "node:child_process";
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
// Every request path must start with this; anything else (graphql, user, orgs) is refused.
const REST_PATH =
  /^repos\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.~%/-]*)?(?:\?[A-Za-z0-9_=&.-]*)?$/;

export function ghArgs(path) {
  if (
    typeof path !== "string" ||
    !REST_PATH.test(path) ||
    /graphql/i.test(path)
  )
    throw new Error(`refused_path:${String(path).slice(0, 80)}`);
  return [
    "api",
    "--method",
    "GET",
    "-H",
    "Accept: application/vnd.github+json",
    "-H",
    "X-GitHub-Api-Version: 2022-11-28",
    path,
  ];
}

export function ghGet(path) {
  const args = ghArgs(path);
  return new Promise((resolve, reject) => {
    execFile(
      "gh",
      args,
      { maxBuffer: 16 * 1024 * 1024, timeout: 30_000 },
      (error, stdout) => {
        if (error)
          return reject(new Error(`gh_api_failed:${path.split("?")[0]}`));
        try {
          resolve(JSON.parse(stdout));
        } catch {
          reject(new Error(`gh_api_unparseable:${path.split("?")[0]}`));
        }
      },
    );
  });
}

const ref = (name) => encodeURIComponent(name).replace(/%2F/g, "/");

/**
 * @returns {Promise<import("../../lib/living-map/agents/stack-librarian/types").StackSnapshot & { collectionNotes: string[] }>}
 */
export async function buildSnapshot({
  api,
  repo,
  now = () => new Date().toISOString(),
  limit = 40,
  maxContainmentChecks = 200,
}) {
  if (!REPO.test(repo ?? "")) throw new Error("invalid_repo");
  const notes = [];
  const base = `repos/${repo}`;
  const attempt = async (path, fallback) => {
    try {
      return await api(path);
    } catch (error) {
      notes.push(`${error?.message ?? "gh_api_failed"}`.slice(0, 160));
      return fallback;
    }
  };

  const info = await api(base);
  const defaultBranch =
    typeof info?.default_branch === "string" ? info.default_branch : "main";
  const branches = [];
  for (let page = 1; page <= 5; page += 1) {
    const batch = await attempt(
      `${base}/branches?per_page=100&page=${page}`,
      null,
    );
    if (!Array.isArray(batch)) break;
    branches.push(
      ...batch
        .map((b) => ({ name: b.name, sha: b.commit?.sha }))
        .filter((b) => typeof b.name === "string" && typeof b.sha === "string"),
    );
    if (batch.length < 100) break;
    if (page === 5) notes.push("branches_truncated_at_500");
  }

  const perPage = Math.max(1, Math.min(100, Number(limit) || 40));
  const rawPulls = await api(
    `${base}/pulls?state=all&sort=updated&direction=desc&per_page=${perPage}`,
  );
  if (!Array.isArray(rawPulls)) throw new Error("unexpected_pulls_response");
  if (rawPulls.length === perPage)
    notes.push(`pulls_limited_to_${perPage}_most_recently_updated`);

  const mergedHeads = new Set(
    rawPulls.filter((p) => p.merged_at).map((p) => p.head?.ref),
  );
  const openHeads = new Set(
    rawPulls.filter((p) => p.state === "open").map((p) => p.head?.ref),
  );
  const known = new Set(branches.map((b) => b.name));
  // Candidate branches a head might already be inside: the default branch, consolidations, open stacks.
  const candidates = [defaultBranch, ...mergedHeads, ...openHeads].filter(
    (name, i, all) => name && known.has(name) && all.indexOf(name) === i,
  );
  let containmentBudget = maxContainmentChecks;

  const pulls = [];
  for (const raw of rawPulls) {
    const number = raw.number;
    const headSha = raw.head?.sha;
    const merged = Boolean(raw.merged_at);
    const reviews = await attempt(
      `${base}/pulls/${number}/reviews?per_page=100`,
      null,
    );
    const runs = await attempt(
      `${base}/commits/${headSha}/check-runs?per_page=100`,
      null,
    );
    let checks = null;
    if (runs && Array.isArray(runs.check_runs)) {
      checks = [];
      for (const run of runs.check_runs) {
        let annotations;
        if (run.conclusion === "failure" && run.output?.annotations_count > 0) {
          const list = await attempt(
            `${base}/check-runs/${run.id}/annotations?per_page=50`,
            [],
          );
          annotations = (Array.isArray(list) ? list : []).map((a) => ({
            level: a.annotation_level ?? null,
            message:
              typeof a.message === "string" ? a.message.slice(0, 500) : null,
          }));
        }
        checks.push({
          name: String(run.name ?? ""),
          status: String(run.status ?? ""),
          conclusion: run.conclusion ?? null,
          ...(annotations && { annotations }),
        });
      }
      if (runs.total_count > runs.check_runs.length)
        notes.push(`checks_truncated:#${number}`);
    }
    let commits = { ahead: null, behind: null };
    if (!merged) {
      const compare = await attempt(
        `${base}/compare/${ref(raw.base?.ref ?? "")}...${headSha}`,
        null,
      );
      if (compare && Number.isInteger(compare.ahead_by))
        commits = { ahead: compare.ahead_by, behind: compare.behind_by };
    }
    let containedIn = null;
    if (!merged && containmentBudget >= candidates.length) {
      containedIn = [];
      for (const branch of candidates.filter(
        (name) => name !== raw.head?.ref,
      )) {
        containmentBudget -= 1;
        const compare = await attempt(
          `${base}/compare/${ref(branch)}...${headSha}`,
          null,
        );
        if (!compare) {
          containedIn = null;
          break;
        }
        if (compare.status === "behind" || compare.status === "identical")
          containedIn.push(branch);
      }
    } else if (!merged) {
      notes.push(`containment_budget_exhausted:#${number}`);
    }
    pulls.push({
      number,
      title: String(raw.title ?? ""),
      body: typeof raw.body === "string" ? raw.body.slice(0, 2000) : null,
      state: raw.state === "open" ? "open" : "closed",
      draft: raw.draft === true,
      merged,
      head: { ref: String(raw.head?.ref ?? ""), sha: String(headSha ?? "") },
      base: {
        ref: String(raw.base?.ref ?? ""),
        sha: String(raw.base?.sha ?? ""),
      },
      updatedAt: String(raw.updated_at ?? ""),
      checks,
      reviewCount: Array.isArray(reviews)
        ? reviews.filter((r) => r.state !== "PENDING").length
        : null,
      commits,
      containedIn,
    });
  }
  return {
    schemaVersion: 1,
    capturedAt: now(),
    repository: repo,
    defaultBranch,
    branches,
    pulls,
    collectionNotes: notes,
  };
}

function option(args, name) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

async function main() {
  if (process.env.THREADFLO_HQ_AGENT_SNAPSHOT !== "1") {
    process.stderr.write(
      "snapshot-github is off. Set THREADFLO_HQ_AGENT_SNAPSHOT=1 to run read-only GitHub REST GET calls.\n",
    );
    process.exit(2);
  }
  const args = process.argv.slice(2);
  const repo = option(args, "--repo");
  if (!REPO.test(repo ?? "")) {
    process.stderr.write(
      "usage: snapshot-github.mjs --repo owner/name [--limit 40] [--out file.json]\n",
    );
    process.exit(2);
  }
  const snapshot = await buildSnapshot({
    api: ghGet,
    repo,
    limit: Number(option(args, "--limit") ?? 40),
  });
  const text = JSON.stringify(snapshot, null, 2) + "\n";
  const out = option(args, "--out");
  if (out) writeFileSync(out, text, { flag: "wx" });
  else process.stdout.write(text);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch((error) => {
    process.stderr.write(`${error?.message ?? "failed"}\n`);
    process.exit(1);
  });
}
