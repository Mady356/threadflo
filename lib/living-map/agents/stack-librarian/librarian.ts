/**
 * Stack Librarian: a read-only map of stacked pull requests and what changed since the last visit.
 *
 * Pure function of one or two snapshots. It never merges, closes, retargets, rebases, reruns
 * checks, comments or reviews. PR titles and bodies are data; no finding depends on them.
 */
import {
  type Caveat,
  type RecordOutputProposal,
  hoursBetween,
  outputProposal,
  quoteData,
  shortSha,
  stableHash,
} from "../shared/ledger-records";
import type {
  CheckRun,
  CheckState,
  FindingKind,
  PullSnapshot,
  StackFinding,
  StackLibrarianReport,
  StackNode,
  StackSnapshot,
  StackTree,
  VisitDiff,
} from "./types";

export type StackLibrarianOptions = { component?: string };

const NAMESPACE = "threadflo-hq:stack-librarian";
const NEVER = [
  "merge, close, reopen or retarget a pull request",
  "push, rebase or delete a branch",
  "rerun or cancel checks",
  "comment, review or approve",
  "write to HQ, the Brain or merchant records",
];
const FAILING = new Set(["failure", "timed_out", "cancelled"]);
const PASSING = new Set(["success", "neutral", "skipped"]);
// GitHub's wording when a hosted job is refused for billing or spending limits.
const BILLING =
  /recent account payments have failed|spending limit needs to be increased|billing issue/i;

function validPull(value: unknown): value is PullSnapshot {
  const p = value as PullSnapshot;
  return (
    Boolean(p) &&
    Number.isSafeInteger(p.number) &&
    p.number > 0 &&
    (p.state === "open" || p.state === "closed") &&
    typeof p.head?.ref === "string" &&
    typeof p.head?.sha === "string" &&
    typeof p.base?.ref === "string" &&
    typeof p.base?.sha === "string"
  );
}

function indexPulls(
  snapshot: StackSnapshot,
  caveats: Caveat[],
): Map<number, PullSnapshot> {
  const pulls = new Map<number, PullSnapshot>();
  const raw: unknown[] = Array.isArray(snapshot?.pulls) ? snapshot.pulls : [];
  let invalid = 0;
  for (const value of raw) {
    if (!validPull(value)) {
      invalid += 1;
      continue;
    }
    const prior = pulls.get(value.number);
    if (prior) {
      caveats.push({
        code: "duplicate_pull_record",
        detail: `#${value.number} appears twice; the later updatedAt is used.`,
      });
      if (Date.parse(prior.updatedAt) >= Date.parse(value.updatedAt)) continue;
    }
    pulls.set(value.number, value);
  }
  if (invalid)
    caveats.push({
      code: "invalid_pull_records",
      detail: `${invalid} pull records were malformed and ignored.`,
    });
  return pulls;
}

export function checkState(checks: CheckRun[] | null | undefined): {
  state: CheckState;
  reasons: string[];
} {
  if (checks === null || checks === undefined)
    return { state: "unknown", reasons: ["checks_not_fetched"] };
  if (!checks.length) return { state: "absent", reasons: ["no_check_runs"] };
  const blocked = checks.filter(
    (c) =>
      c.blockedBeforeStart === true ||
      c.conclusion === "startup_failure" ||
      (c.conclusion === "failure" &&
        (c.annotations ?? []).some(
          (a) =>
            a?.level === "failure" && BILLING.test(String(a?.message ?? "")),
        )),
  );
  const failing = checks.filter(
    (c) =>
      c.status === "completed" &&
      FAILING.has(String(c.conclusion)) &&
      !blocked.includes(c),
  );
  if (failing.length)
    return {
      state: "failing",
      reasons: failing.map((c) => `failed:${quoteData(c.name, 60)}`),
    };
  if (blocked.length)
    return {
      state: "blocked_before_start",
      reasons: blocked.map((c) => `blocked:${quoteData(c.name, 60)}`),
    };
  if (checks.some((c) => c.status !== "completed"))
    return { state: "pending", reasons: ["checks_running"] };
  if (checks.every((c) => PASSING.has(String(c.conclusion))))
    return { state: "passing", reasons: [] };
  return {
    state: "unknown",
    reasons: checks
      .filter((c) => !PASSING.has(String(c.conclusion)))
      .map((c) => `unrecognised:${quoteData(c.conclusion, 30)}`),
  };
}

function finding(
  kind: FindingKind,
  pulls: number[],
  status: StackFinding["status"],
  reasonCodes: string[],
  evidence: string[],
  detail: string,
): StackFinding {
  // The first number passed is the PR the finding is about; the rest are related.
  const sorted = [...new Set(pulls)].sort((a, b) => a - b);
  const caseKey = `${kind}:${sorted.join(",")}`;
  return {
    caseKey,
    revision: stableHash({ kind, sorted, reasonCodes, evidence }).slice(0, 16),
    kind,
    subject: pulls[0],
    pulls: sorted,
    status,
    reasonCodes,
    evidence,
    detail,
    authorizedActions: [],
  };
}

type Graph = {
  parent: Map<number, number | null>;
  stacks: StackTree[];
  findings: StackFinding[];
};

function buildStacks(open: PullSnapshot[]): Graph {
  const findings: StackFinding[] = [];
  const parent = new Map<number, number | null>();
  for (const pull of open) {
    const candidates = open.filter(
      (q) => q.number !== pull.number && q.head.ref === pull.base.ref,
    );
    if (candidates.length > 1) {
      findings.push(
        finding(
          "stack_ambiguous_parent",
          [pull.number, ...candidates.map((c) => c.number)],
          "unverified",
          ["several_open_prs_share_head_ref"],
          [`base:${quoteData(pull.base.ref, 80)}`],
          "Several open PRs use this PR's base branch as their head; the parent is not chosen.",
        ),
      );
    }
    parent.set(
      pull.number,
      candidates.length === 1 ? candidates[0].number : null,
    );
  }
  // Break cycles (A based on B based on A) so every PR has a root.
  for (const pull of open) {
    const seen = [pull.number];
    let cursor = parent.get(pull.number) ?? null;
    while (cursor !== null) {
      if (seen.includes(cursor)) {
        findings.push(
          finding(
            "stack_cycle",
            seen,
            "unverified",
            ["base_chain_cycle"],
            seen.map((n) => `pull:${n}`),
            "Base branches form a cycle; the chain is cut here.",
          ),
        );
        parent.set(seen[seen.length - 1], null);
        break;
      }
      seen.push(cursor);
      cursor = parent.get(cursor) ?? null;
    }
  }
  const byNumber = new Map(open.map((p) => [p.number, p]));
  const chainOf = (number: number) => {
    const parents: number[] = [];
    const bases: string[] = [byNumber.get(number)!.base.ref];
    let cursor = parent.get(number) ?? null;
    while (cursor !== null && !parents.includes(cursor)) {
      parents.push(cursor);
      bases.push(byNumber.get(cursor)!.base.ref);
      cursor = parent.get(cursor) ?? null;
    }
    return { parents, bases };
  };
  const roots = new Map<number, StackNode[]>();
  for (const pull of [...open].sort((a, b) => a.number - b.number)) {
    const { parents, bases } = chainOf(pull.number);
    const root = parents.length ? parents[parents.length - 1] : pull.number;
    const node: StackNode = {
      number: pull.number,
      title: quoteData(pull.title, 100),
      draft: pull.draft === true,
      headRef: quoteData(pull.head.ref, 120),
      baseRef: quoteData(pull.base.ref, 120),
      baseChain: bases.map((b) => quoteData(b, 120)),
      parents,
      children: open
        .filter((q) => parent.get(q.number) === pull.number)
        .map((q) => q.number)
        .sort((a, b) => a - b),
    };
    roots.set(root, [...(roots.get(root) ?? []), node]);
  }
  const stacks = [...roots.entries()]
    .sort(([a], [b]) => a - b)
    .map(([root, nodes]) => ({
      root,
      rootBase: quoteData(byNumber.get(root)!.base.ref, 120),
      nodes,
    }));
  return { parent, stacks, findings };
}

function overlaps(
  stacks: StackTree[],
  open: Map<number, PullSnapshot>,
  defaultBranch: string,
): StackFinding[] {
  const found: StackFinding[] = [];
  for (let i = 0; i < stacks.length; i += 1) {
    for (let j = i + 1; j < stacks.length; j += 1) {
      const [a, b] = [stacks[i], stacks[j]];
      const reasons: string[] = [];
      const evidence: string[] = [];
      const pulls = new Set<number>();
      const rootA = open.get(a.root)!.base.ref;
      if (rootA === open.get(b.root)!.base.ref && rootA !== defaultBranch) {
        reasons.push("shared_unmerged_base");
        evidence.push(`base:${quoteData(rootA, 80)}`);
        pulls.add(a.root).add(b.root);
      }
      for (const [x, y] of [
        [a, b],
        [b, a],
      ] as const) {
        const heads = new Map(
          y.nodes.map((n) => [open.get(n.number)!.head.ref, n.number]),
        );
        for (const node of x.nodes) {
          for (const branch of open.get(node.number)!.containedIn ?? []) {
            const other = heads.get(branch);
            if (other !== undefined) {
              reasons.push("head_contained_in_other_stack");
              evidence.push(`pull:${node.number}⊂${quoteData(branch, 80)}`);
              pulls.add(node.number).add(other);
            }
          }
        }
      }
      if (reasons.length) {
        found.push(
          finding(
            "stack_overlap",
            [...pulls],
            "attention",
            [...new Set(reasons)],
            evidence.sort(),
            `Stacks rooted at #${a.root} and #${b.root} touch the same branch lineage.`,
          ),
        );
      }
    }
  }
  return found;
}

function branchHead(
  ref: string,
  snapshot: StackSnapshot,
  open: PullSnapshot[],
): string | null {
  const branch = (snapshot.branches ?? []).find((b) => b.name === ref);
  if (branch) return branch.sha;
  const heads = open.filter((p) => p.head.ref === ref);
  return heads.length === 1 ? heads[0].head.sha : null;
}

function pullFindings(
  snapshot: StackSnapshot,
  pulls: Map<number, PullSnapshot>,
  caveats: Caveat[],
): StackFinding[] {
  const all = [...pulls.values()].sort((a, b) => a.number - b.number);
  const open = all.filter((p) => p.state === "open");
  const merged = all.filter((p) => p.merged);
  const consolidations = new Map(merged.map((p) => [p.head.ref, p.number]));
  const found: StackFinding[] = [];
  const unknownBase: number[] = [];

  for (const pull of open) {
    const head = branchHead(pull.base.ref, snapshot, open);
    if (head === null) unknownBase.push(pull.number);
    else if (head !== pull.base.sha) {
      found.push(
        finding(
          "stale_base",
          [pull.number],
          "attention",
          ["recorded_base_sha_behind_base_head"],
          [`recorded:${shortSha(pull.base.sha)}`, `current:${shortSha(head)}`],
          `Recorded base ${shortSha(pull.base.sha)} differs from ${quoteData(pull.base.ref, 60)} at ${shortSha(head)}${pull.commits?.behind ? `; ${pull.commits.behind} commits behind` : ""}.`,
        ),
      );
    }
    if (pull.reviewCount === null || pull.reviewCount === undefined) {
      found.push(
        finding(
          "review_unknown",
          [pull.number],
          "unverified",
          ["reviews_not_fetched"],
          [],
          "Review count was not fetched.",
        ),
      );
    } else if (pull.reviewCount === 0) {
      found.push(
        finding(
          "no_review",
          [pull.number],
          pull.draft ? "informational" : "attention",
          [pull.draft ? "draft_without_review" : "ready_without_review"],
          [],
          "No reviews recorded.",
        ),
      );
    }
    const checks = checkState(pull.checks);
    const kind: Partial<Record<CheckState, FindingKind>> = {
      failing: "checks_failing",
      blocked_before_start: "checks_blocked_before_start",
      absent: "checks_absent",
      unknown: "checks_unknown",
    };
    const checkKind = kind[checks.state];
    if (checkKind) {
      found.push(
        finding(
          checkKind,
          [pull.number],
          checks.state === "unknown" ? "unverified" : "attention",
          checks.reasons,
          [`head:${shortSha(pull.head.sha)}`],
          checks.state === "blocked_before_start"
            ? "Checks were refused before they started; this is not a code result."
            : checks.state === "failing"
              ? "Checks ran and failed."
              : checks.state === "absent"
                ? "No check runs exist for the head commit."
                : "Check results are unknown.",
        ),
      );
    }
  }
  if (unknownBase.length)
    caveats.push({
      code: "base_head_unknown",
      detail: `Base staleness unverified for ${unknownBase.map((n) => `#${n}`).join(", ")}.`,
    });

  for (const pull of all.filter((p) => p.state === "closed" && !p.merged)) {
    if (pull.containedIn === null || pull.containedIn === undefined) {
      found.push(
        finding(
          "closed_containment_unknown",
          [pull.number],
          "unverified",
          ["containment_not_checked"],
          [`head:${shortSha(pull.head.sha)}`],
          "Closed without merge; whether its commits landed elsewhere was not checked.",
        ),
      );
      continue;
    }
    const via = pull.containedIn
      .filter((b) => b === snapshot.defaultBranch || consolidations.has(b))
      .map((b) =>
        b === snapshot.defaultBranch
          ? `branch:${quoteData(b, 80)}`
          : `merged_pull:${consolidations.get(b)}`,
      )
      .sort();
    if (via.length) {
      const merger = pull.containedIn
        .map((b) => consolidations.get(b))
        .filter((n): n is number => n !== undefined);
      found.push(
        finding(
          "closed_contained_in_merge",
          [pull.number, ...merger],
          "informational",
          ["head_in_merged_history"],
          via,
          `Closed; its head ${shortSha(pull.head.sha)} is inside merged history.`,
        ),
      );
    } else {
      found.push(
        finding(
          "closed_not_contained",
          [pull.number],
          "attention",
          ["head_not_in_merged_history"],
          pull.containedIn.map((b) => `branch:${quoteData(b, 80)}`).sort(),
          "Closed without merge and its head is not in the default branch or a merged PR; the work may be unmerged.",
        ),
      );
    }
  }
  return found;
}

export function diffSnapshots(
  previous: StackSnapshot,
  current: StackSnapshot,
): VisitDiff {
  const caveats: Caveat[] = [];
  const before = indexPulls(previous, caveats);
  const after = indexPulls(current, caveats);
  const elapsed = hoursBetween(previous?.capturedAt, current?.capturedAt);
  if (elapsed === null || elapsed < 0)
    caveats.push({
      code: "snapshots_out_of_order",
      detail: "The previous snapshot is not older than the current one.",
    });
  const changes: VisitDiff["changes"] = [];
  const failingish = new Set<CheckState>(["failing", "blocked_before_start"]);
  for (const [number, now] of [...after.entries()].sort(([a], [b]) => a - b)) {
    const was = before.get(number);
    if (!was) {
      changes.push({
        number,
        change: "new",
        detail:
          now.state === "open"
            ? "Opened since the last visit."
            : `First seen ${now.merged ? "merged" : "closed"}.`,
      });
      continue;
    }
    if (was.state === "open" && now.state === "closed")
      changes.push({
        number,
        change: now.merged ? "merged" : "closed",
        detail: now.merged ? "Merged." : "Closed without merge.",
      });
    if (was.state === "closed" && now.state === "open")
      changes.push({ number, change: "reopened", detail: "Reopened." });
    if (was.base.ref !== now.base.ref)
      changes.push({
        number,
        change: "retargeted",
        detail: `Base ${quoteData(was.base.ref, 60)} → ${quoteData(now.base.ref, 60)}.`,
      });
    const [then, latest] = [
      checkState(was.checks).state,
      checkState(now.checks).state,
    ];
    if (failingish.has(latest) && !failingish.has(then)) {
      changes.push({
        number,
        change: "newly_failing",
        detail:
          latest === "blocked_before_start"
            ? `Checks blocked before start (were ${then}).`
            : `Checks failing (were ${then}).`,
      });
    }
    if (
      typeof was.reviewCount === "number" &&
      typeof now.reviewCount === "number"
    ) {
      if (now.reviewCount > was.reviewCount)
        changes.push({
          number,
          change: "new_reviews",
          detail: `+${now.reviewCount - was.reviewCount} reviews.`,
        });
    } else if (typeof now.reviewCount === "number" && now.reviewCount > 0) {
      caveats.push({
        code: "review_baseline_unknown",
        detail: `#${number}: previous review count was not fetched.`,
      });
    }
  }
  for (const number of [...before.keys()]
    .filter((n) => !after.has(n))
    .sort((a, b) => a - b)) {
    changes.push({
      number,
      change: "missing_from_current_snapshot",
      detail: "Not in the current snapshot; its state is unknown, not closed.",
    });
  }
  return {
    from: previous?.capturedAt,
    to: current?.capturedAt,
    changes,
    caveats,
  };
}

export function analyzeStacks(
  snapshot: StackSnapshot,
  previous: StackSnapshot | null = null,
  options: StackLibrarianOptions = {},
): StackLibrarianReport {
  const caveats: Caveat[] = [];
  if (snapshot?.schemaVersion !== 1)
    caveats.push({
      code: "unsupported_schema_version",
      detail: "Snapshot schemaVersion is not 1.",
    });
  const defaultBranch =
    typeof snapshot?.defaultBranch === "string"
      ? snapshot.defaultBranch
      : "main";
  const pulls = indexPulls(snapshot, caveats);
  const open = [...pulls.values()].filter((p) => p.state === "open");
  const graph = buildStacks(open);
  for (const note of Array.isArray(snapshot?.collectionNotes)
    ? snapshot.collectionNotes
    : []) {
    caveats.push({ code: "collection_note", detail: quoteData(note, 200) });
  }
  const findings = [
    ...graph.findings,
    ...pullFindings(snapshot, pulls, caveats),
    ...overlaps(
      graph.stacks,
      new Map(open.map((p) => [p.number, p])),
      defaultBranch,
    ),
  ];
  const unique = [
    ...new Map(findings.map((f) => [f.caseKey, f])).values(),
  ].sort((a, b) => (a.caseKey < b.caseKey ? -1 : 1));
  const checkStates = Object.fromEntries(
    [...pulls.values()].map((p) => [p.number, checkState(p.checks).state]),
  );
  const sinceLastVisit = previous ? diffSnapshots(previous, snapshot) : null;

  const attention = unique.filter((f) => f.status !== "informational");
  const count = (kind: FindingKind) =>
    unique.filter((f) => f.kind === kind).map((f) => `#${f.subject}`);
  const proposals: RecordOutputProposal[] = [
    outputProposal({
      namespace: NAMESPACE,
      caseKey: "stack-status",
      revision: stableHash({
        stacks: graph.stacks.map((s) =>
          s.nodes.map((n) => [n.number, n.parents]),
        ),
        findings: unique.map((f) => [f.caseKey, f.revision]),
      }).slice(0, 16),
      component: options.component,
      title: `Stack status · ${open.length} open PRs in ${graph.stacks.length} stacks · ${attention.length} findings to review`,
      summary: [
        graph.stacks
          .filter((s) => s.nodes.length > 1)
          .map(
            (s) =>
              `Stack #${s.root} on ${s.rootBase}: ${s.nodes.map((n) => `#${n.number}`).join(" → ")}.`,
          )
          .join(" "),
        `Stale base: ${count("stale_base").join(", ") || "none"}.`,
        `No review: ${count("no_review").join(", ") || "none"}.`,
        `Failing checks: ${count("checks_failing").join(", ") || "none"}. Blocked before start: ${count("checks_blocked_before_start").join(", ") || "none"}. No checks: ${count("checks_absent").join(", ") || "none"}.`,
        `Closed but contained in merged work: ${count("closed_contained_in_merge").join(", ") || "none"}. Closed and not contained: ${count("closed_not_contained").join(", ") || "none"}.`,
        `Overlapping stacks: ${unique.filter((f) => f.kind === "stack_overlap").length}.`,
        caveats.length
          ? `Caveats: ${caveats.map((c) => c.code).join(", ")}.`
          : "",
        "Read-only; nothing was merged, closed, retargeted or rerun.",
      ]
        .filter(Boolean)
        .join(" "),
      source:
        snapshot?.repository &&
        /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(snapshot.repository)
          ? `https://github.com/${snapshot.repository}/pulls`
          : null,
    }),
  ];
  if (sinceLastVisit) {
    proposals.push(
      outputProposal({
        namespace: NAMESPACE,
        caseKey: `since-last-visit:${sinceLastVisit.from}`,
        revision: stableHash(sinceLastVisit).slice(0, 16),
        component: options.component,
        title: `Since last visit · ${sinceLastVisit.changes.length} pull request changes`,
        summary:
          sinceLastVisit.changes
            .map(
              (c) => `#${c.number} ${c.change.replace(/_/g, " ")}: ${c.detail}`,
            )
            .join(" ") || "No changes.",
      }),
    );
  }
  return {
    agent: "stack-librarian",
    capturedAt: snapshot?.capturedAt,
    stacks: graph.stacks,
    findings: unique,
    checkStates,
    sinceLastVisit,
    proposals,
    caveats,
    authorizedActions: [],
    never: NEVER,
  };
}
