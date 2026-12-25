import { createHash } from "node:crypto";
import { GRAPH_VERSION } from "../../graph";
import {
  areasForPath,
  governingScope,
  LIVING_MAP,
  MAPPING_RULE,
  MIGRATION_PREFIX,
  type Graph,
} from "./mapping";
import type {
  BrainKeeperReport,
  BrainUpdateDraft,
  Case,
  Caveat,
  DecisionIndex,
  DecisionRecord,
  MappingCitation,
  PrSnapshot,
  PullRequestRecord,
  ReasonCode,
} from "./types";

/**
 * Brain Keeper. Deterministic, read/propose only. PR titles and bodies are data:
 * they are scanned for decision-id tokens and nothing else. The engine never
 * writes to the Brain, never changes a decision's status and never merges.
 */

export const STALE_INDEX_DAYS = 7;
const DECISION_ID = /\b(?:DEC|MAP|UPD|REQ|INT(?:-[A-Z]{2,5})?)-\d{2,4}\b/g;
const TEST_PATH =
  /(^|\/)(tests?|e2e|__tests__)\/|[.-](test|tests|spec)\.[cm]?[jt]sx?$/;

const sha = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

export function citedDecisionIds(
  pr: Pick<PullRequestRecord, "title" | "body">,
) {
  return [
    ...new Set(`${pr.title}\n${pr.body}`.match(DECISION_ID) ?? []),
  ].sort();
}

/** One inert line: control characters removed, whitespace collapsed, bounded length. */
export function quote(text: string, limit = 160) {
  const flat = Array.from(text, (char) =>
    char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127 ? " " : char,
  )
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  return flat.length > limit ? `${flat.slice(0, limit - 1)}…` : flat;
}

type IndexView = {
  usable: Map<string, DecisionRecord>;
  conflicted: Set<string>;
  unavailable: Set<string>;
};

function viewIndex(index: DecisionIndex): IndexView {
  const groups = new Map<string, DecisionRecord[]>();
  for (const record of index.records)
    groups.set(record.id, [...(groups.get(record.id) ?? []), record]);
  const usable = new Map<string, DecisionRecord>();
  const conflicted = new Set<string>();
  for (const [id, records] of groups) {
    const shapes = new Set(
      records.map((record) =>
        JSON.stringify([record.status, [...record.areas].sort()]),
      ),
    );
    if (shapes.size > 1) conflicted.add(id);
    else usable.set(id, records[0]);
  }
  return { usable, conflicted, unavailable: new Set(index.unavailable) };
}

function makeCase(
  kind: Case["kind"],
  pr: PullRequestRecord,
  area: string | null,
  decisionId: string | null,
  reasonCodes: ReasonCode[],
  evidence: Case["evidence"],
  status: Case["status"],
): Case {
  const fingerprint = sha({ kind, pr: pr.number, area, decisionId });
  return {
    fingerprint,
    revision: sha({ fingerprint, reasonCodes, evidence, status }),
    kind,
    status,
    pr: { number: pr.number, url: pr.url, state: pr.state },
    area,
    decisionId,
    reasonCodes,
    evidence,
    authorizedActions: [],
  };
}

export function analyze(
  snapshot: PrSnapshot,
  index: DecisionIndex | null,
  graph: Graph = LIVING_MAP,
): BrainKeeperReport {
  const caveats: Caveat[] = [];
  const cases: Case[] = [];
  const drafts: BrainUpdateDraft[] = [];
  const base = {
    agent: "brain-keeper" as const,
    version: 1 as const,
    inputDigest: sha({ snapshot, index }),
    mapping: {
      source: "lib/living-map/graph.ts" as const,
      graphVersion: GRAPH_VERSION,
      rule: MAPPING_RULE,
    },
    brainChecked: false as const,
    authorizedActions: [] as [],
  };
  if (!index) {
    caveats.push({
      code: "index_missing",
      pr: null,
      detail: [
        "No decision index was supplied; every governance check abstains.",
      ],
    });
    return { ...base, status: "abstained", cases, drafts, caveats };
  }
  const view = viewIndex(index);
  const stale =
    Date.parse(snapshot.capturedAt) - Date.parse(index.observedAt) >
    STALE_INDEX_DAYS * 86_400_000;
  if (stale)
    caveats.push({
      code: "index_stale",
      pr: null,
      detail: [index.observedAt, snapshot.capturedAt],
    });
  if (view.conflicted.size)
    caveats.push({
      code: "index_conflict",
      pr: null,
      detail: [...view.conflicted].sort(),
    });

  for (const pr of [...snapshot.pullRequests].sort(
    (a, b) => a.number - b.number,
  )) {
    if (pr.state === "closed") {
      caveats.push({
        code: "closed_unmerged_skipped",
        pr: pr.number,
        detail: [],
      });
      continue;
    }
    const cited = citedDecisionIds(pr);
    const paths = pr.changedPaths ? [...new Set(pr.changedPaths)].sort() : null;

    // (b) cited ids that do not exist in the index.
    for (const id of cited) {
      if (view.usable.has(id) || view.conflicted.has(id)) continue;
      if (view.unavailable.has(id)) {
        caveats.push({
          code: "decision_unreadable",
          pr: pr.number,
          detail: [id],
        });
        continue;
      }
      const reasons: ReasonCode[] = stale
        ? ["decision_id_not_in_index", "index_stale"]
        : ["decision_id_not_in_index"];
      cases.push(
        makeCase(
          "unknown_decision_id",
          pr,
          null,
          id,
          reasons,
          {
            mapping: [],
            citedDecisionIds: cited,
            changedPaths: paths ?? [],
            indexGoverning: [],
          },
          stale ? "needs_confirmation" : "open",
        ),
      );
    }

    // (a) workflow areas touched without a governing citation.
    if (!paths) {
      caveats.push({
        code: "changed_paths_missing",
        pr: pr.number,
        detail: [],
      });
      if (pr.state === "merged")
        caveats.push({
          code: "no_affected_brain_records",
          pr: pr.number,
          detail: ["changed paths not captured"],
        });
      continue;
    }
    const byArea = new Map<string, MappingCitation[]>();
    const unmapped: string[] = [];
    const engineering: string[] = [];
    const unmappedMigrations: string[] = [];
    for (const path of paths) {
      const hits = areasForPath(graph, path);
      if (!hits.length) {
        if (path.startsWith(MIGRATION_PREFIX)) unmappedMigrations.push(path);
        else if (areasForPath(graph, path, true).length) engineering.push(path);
        else if (!TEST_PATH.test(path)) unmapped.push(path);
      }
      for (const hit of hits)
        byArea.set(hit.area, [...(byArea.get(hit.area) ?? []), hit.citation]);
    }
    if (unmapped.length)
      caveats.push({ code: "unmapped_paths", pr: pr.number, detail: unmapped });
    if (engineering.length)
      caveats.push({
        code: "non_business_paths",
        pr: pr.number,
        detail: engineering,
      });

    const citedRecords = cited
      .map((id) => view.usable.get(id))
      .filter((record): record is DecisionRecord => Boolean(record));
    const uncertain = cited.filter(
      (id) => view.conflicted.has(id) || view.unavailable.has(id),
    );
    const uncovered: string[] = [];
    for (const [area, mapping] of [...byArea].sort(([a], [b]) =>
      a.localeCompare(b),
    )) {
      const scope = governingScope(graph, area);
      const governing = citedRecords.filter((record) =>
        record.areas.some((item) => scope.includes(item)),
      );
      if (governing.some((record) => record.status === "accepted")) continue;
      uncovered.push(area);
      if (uncertain.length) {
        // A cited decision could not be read or conflicts: abstain rather than guess.
        caveats.push({
          code: "decision_unreadable",
          pr: pr.number,
          detail: [area, ...uncertain],
        });
        continue;
      }
      const reasons: ReasonCode[] = !cited.length
        ? ["no_decision_cited"]
        : governing.length
          ? ["governing_decision_not_accepted"]
          : ["cited_decisions_do_not_govern_area"];
      const indexGoverning = [...view.usable.values()]
        .filter(
          (record) =>
            record.status === "accepted" &&
            record.areas.some((item) => scope.includes(item)),
        )
        .map((record) => record.id)
        .sort();
      cases.push(
        makeCase(
          "uncited_workflow_change",
          pr,
          area,
          null,
          reasons,
          {
            mapping,
            citedDecisionIds: cited,
            changedPaths: paths,
            indexGoverning,
          },
          "open",
        ),
      );
    }
    if (unmappedMigrations.length) {
      uncovered.push("records:unmapped-migration");
      cases.push(
        makeCase(
          "uncited_workflow_change",
          pr,
          "records:unmapped-migration",
          null,
          ["schema_change_unmapped"],
          {
            mapping: [],
            citedDecisionIds: cited,
            changedPaths: unmappedMigrations,
            indexGoverning: [],
          },
          "needs_confirmation",
        ),
      );
    }

    // (c) draft Brain update for merged PRs.
    if (pr.state !== "merged") continue;
    const areas = [...byArea.keys()].sort();
    const governingIds = [...view.usable.values()]
      .filter(
        (record) =>
          record.status === "accepted" &&
          areas.some((area) =>
            record.areas.some((item) =>
              governingScope(graph, area).includes(item),
            ),
          ),
      )
      .map((record) => record.id);
    const affectedRecords = [
      ...new Set([
        ...citedRecords
          .filter((record) => record.status === "accepted")
          .map((record) => record.id),
        ...governingIds,
      ]),
    ].sort();
    if (!affectedRecords.length && !areas.length) {
      caveats.push({
        code: "no_affected_brain_records",
        pr: pr.number,
        detail: [],
      });
      continue;
    }
    const checks = pr.checks
      ? [...pr.checks].sort((a, b) => a.name.localeCompare(b.name))
      : [];
    if (!pr.checks)
      caveats.push({ code: "checks_missing", pr: pr.number, detail: [] });
    const changedTestPaths = paths.filter((path) => TEST_PATH.test(path));
    const passing =
      checks.some((check) => check.conclusion === "success") &&
      !checks.some((check) => check.conclusion === "failure");
    const status: BrainUpdateDraft["status"] = uncovered.length
      ? "draft_needs_governance"
      : passing ||
          (changedTestPaths.length &&
            !checks.some((check) => check.conclusion === "failure"))
        ? "draft"
        : "draft_needs_evidence";
    const identity = { pr: pr.number, mergeCommitSha: pr.mergeCommitSha };
    const fingerprint = sha({ kind: "brain_update_draft", ...identity });
    const proposedNote =
      `PR #${pr.number} merged${pr.mergeCommitSha ? ` at ${pr.mergeCommitSha.slice(0, 12)}` : ""}. ` +
      `Areas: ${areas.join(", ") || "none mapped"}. Records to review: ${affectedRecords.join(", ") || "none"}. ` +
      "Link the PR and its test evidence; keep prior decisions unchanged; verify the saved text.";
    const draft: Omit<BrainUpdateDraft, "revision"> = {
      kind: "brain_keeper.update_draft",
      format: "brain-keeper-draft-v1",
      formatSource: "assumption",
      rulesFollowed: ["DEC-010", "UPD-01"],
      fingerprint,
      status,
      pr: {
        number: pr.number,
        url: pr.url,
        quotedTitle: quote(pr.title),
        mergeCommitSha: pr.mergeCommitSha,
        mergedAt: pr.mergedAt,
      },
      affectedRecords,
      areas,
      testEvidence: { checks, changedTestPaths, captured: pr.checks !== null },
      proposedNote,
      links: [pr.url, ...checks.map((check) => check.url)],
      preservesPriorDecisions: true,
      supersedes: [],
      requiresVerificationAfterSave: true,
      dryRun: true,
      authorizedActions: [],
    };
    drafts.push({ ...draft, revision: sha(draft) });
  }

  const partial =
    stale ||
    caveats.some((caveat) =>
      [
        "index_conflict",
        "decision_unreadable",
        "changed_paths_missing",
      ].includes(caveat.code),
    );
  return {
    ...base,
    status: partial ? "partial" : "ok",
    cases,
    drafts,
    caveats,
  };
}
