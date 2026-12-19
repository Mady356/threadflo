/**
 * Release Steward: a read-only ledger of what each environment runs against what main contains.
 *
 * Pure function of a snapshot. It never deploys, applies migrations, promotes, or edits HQ.
 * Unknown stays unknown: an environment whose applied migrations were not observed is
 * "unverified", never "0 pending".
 */
import {
  type Caveat,
  type RecordOutputProposal,
  hoursBetween,
  isSha,
  outputProposal,
  quoteData,
  shortSha,
  stableHash,
} from "../shared/ledger-records";
import {
  type EvidenceRequirement,
  GATE_EVIDENCE,
  SCHEMA_FIRST,
  WAIVER_EVIDENCE,
} from "./gates";
import type {
  Comparison,
  Deployment,
  EnvironmentLedgerEntry,
  GateChecklistItem,
  ReleaseEnvironment,
  ReleaseSnapshot,
  ReleaseStewardReport,
} from "./types";

export type ReleaseStewardOptions = {
  /** Hours after which an applied-migration observation is stale. Matches the runner's 24 h baseline rule. */
  staleAfterHours?: number;
  /** Living Map node the proposals are recorded against; must be writable in the recording session. */
  component?: string;
};

const NAMESPACE = "threadflo-hq:release-steward";
const NEVER = [
  "deploy",
  "promote a deployment",
  "apply, repair or revert migrations",
  "change vercel.json or environment variables",
  "mark a release gate satisfied",
  "write to HQ, the Brain or merchant records",
];

const MIGRATION_FILE = /^(\d+)_[A-Za-z0-9_.-]+\.sql$/;
const MIGRATION_PARTS = /^(\d+)_([A-Za-z0-9_.-]+)\.sql$/;

/** A history name without a leading old number: "090_sales_x" and "sales_x" match. */
function migrationName(name: string): string {
  return name.replace(/^\d{3}_/, "").toLowerCase();
}

/** Name → repo version across every migration list in the snapshot. */
function repoVersionsByName(snapshot: ReleaseSnapshot): Map<string, string> {
  const byName = new Map<string, string>();
  for (const list of snapshot.migrations ?? [])
    for (const file of list.files ?? []) {
      const parts =
        typeof file === "string" ? MIGRATION_PARTS.exec(file) : null;
      if (parts) byName.set(migrationName(parts[2]), parts[1]);
    }
  return byName;
}

export function migrationVersions(files: readonly string[]): {
  versions: string[];
  unrecognised: string[];
} {
  const versions = new Set<string>();
  const unrecognised: string[] = [];
  for (const file of files) {
    const match = typeof file === "string" ? MIGRATION_FILE.exec(file) : null;
    if (match) versions.add(match[1]);
    else unrecognised.push(quoteData(file, 120));
  }
  return { versions: [...versions].sort(compareVersions), unrecognised };
}

/** Numbered files (001…) sort before timestamped files (2026…), as Supabase applies them. */
function compareVersions(a: string, b: string): number {
  return a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);
}

function deployedShaVersions(
  snapshot: ReleaseSnapshot,
  sha: string | null,
): string[] {
  if (!sha) return [];
  const list = (snapshot.migrations ?? []).find((m) => m.sha === sha);
  return list ? migrationVersions(list.files ?? []).versions : [];
}

function minus(from: readonly string[], remove: readonly string[]): string[] {
  const gone = new Set(remove);
  return from.filter((item) => !gone.has(item)).sort(compareVersions);
}

function migrationsAt(
  snapshot: ReleaseSnapshot,
  sha: string | null,
  caveats: Caveat[],
): string[] | null {
  if (!sha) return null;
  const entries = (snapshot.migrations ?? []).filter(
    (entry) => entry.sha === sha,
  );
  if (!entries.length) return null;
  const lists = entries.map((entry) =>
    migrationVersions(Array.isArray(entry.files) ? entry.files : []),
  );
  if (new Set(lists.map((list) => list.versions.join())).size > 1) {
    caveats.push({
      code: "conflicting_migration_lists",
      detail: `Two different migration lists were given for ${shortSha(sha)}.`,
    });
    return null;
  }
  for (const file of lists[0].unrecognised) {
    caveats.push({
      code: "unrecognised_migration_file",
      detail: `Ignored "${file}" at ${shortSha(sha)}.`,
    });
  }
  return lists[0].versions;
}

type Relation = EnvironmentLedgerEntry["main"];

function relationToMain(
  snapshot: ReleaseSnapshot,
  deployed: string | null,
  caveats: Caveat[],
): Relation {
  const main = snapshot.main?.sha ?? null;
  const unknown: Relation = {
    sha: main,
    relation: "unknown",
    commitsAhead: null,
    commitsBehind: null,
  };
  if (!main || !deployed) return unknown;
  if (main === deployed)
    return {
      sha: main,
      relation: "identical",
      commitsAhead: 0,
      commitsBehind: 0,
    };
  // Normalise every comparison to "main relative to the deployed commit".
  const views = (snapshot.comparisons ?? []).flatMap((c: Comparison) => {
    if (c.base === deployed && c.head === main)
      return [{ status: c.status, ahead: c.aheadBy, behind: c.behindBy }];
    if (c.base === main && c.head === deployed) {
      const status =
        c.status === "ahead"
          ? "behind"
          : c.status === "behind"
            ? "ahead"
            : c.status;
      return [{ status, ahead: c.behindBy, behind: c.aheadBy }];
    }
    return [];
  });
  if (!views.length) return unknown;
  if (
    new Set(views.map((v) => `${v.status}:${v.ahead}:${v.behind}`)).size > 1
  ) {
    caveats.push({
      code: "conflicting_comparisons",
      detail: `Comparisons of ${shortSha(deployed)} and main disagree.`,
    });
    return unknown;
  }
  const [view] = views;
  const relation =
    view.status === "ahead"
      ? "main_ahead"
      : view.status === "behind"
        ? "deployed_ahead"
        : view.status === "identical"
          ? "identical"
          : "diverged";
  return {
    sha: main,
    relation,
    commitsAhead: view.ahead,
    commitsBehind: view.behind,
  };
}

type Group = {
  environment: string;
  project: string;
  branch: string | null;
  deployments: Deployment[];
};

function groups(
  snapshot: ReleaseSnapshot,
  kinds: Map<string, ReleaseEnvironment>,
): Group[] {
  const byKey = new Map<string, Group>();
  for (const deployment of snapshot.deployments ?? []) {
    const kind = kinds.get(deployment.environment)?.kind;
    // Previews are per branch; production and staging have one current deployment per project.
    const branch =
      kind === "preview" || deployment.environment === "preview"
        ? (deployment.branch ?? null)
        : null;
    const key = JSON.stringify([
      deployment.environment,
      deployment.project,
      branch,
    ]);
    const group = byKey.get(key) ?? {
      environment: deployment.environment,
      project: deployment.project,
      branch,
      deployments: [],
    };
    group.deployments.push(deployment);
    byKey.set(key, group);
  }
  return [...byKey.values()].sort((a, b) =>
    JSON.stringify([a.environment, a.project, a.branch]) <
    JSON.stringify([b.environment, b.project, b.branch])
      ? -1
      : 1,
  );
}

function newest(list: Deployment[]): Deployment | undefined {
  return [...list].sort(
    (a, b) =>
      Date.parse(b.createdAt) - Date.parse(a.createdAt) ||
      (a.id < b.id ? -1 : 1),
  )[0];
}

function selectDeployment(
  group: Group,
  caveats: Caveat[],
): EnvironmentLedgerEntry["deployment"] {
  const marked = group.deployments.filter((d) => d.current === true);
  if (marked.length > 1) {
    caveats.push({
      code: "conflicting_current_deployments",
      detail: `${marked.length} deployments are marked current.`,
    });
    return null;
  }
  const ready = group.deployments.filter((d) => d.state === "READY");
  const chosen = marked[0] ?? newest(ready);
  if (!chosen) {
    caveats.push({
      code: "no_ready_deployment",
      detail: "No READY deployment was observed for this environment.",
    });
    return null;
  }
  if (!marked.length) {
    caveats.push({
      code: "current_inferred",
      detail:
        "The serving deployment was inferred as the newest READY one; an alias or rollback could differ.",
    });
  }
  const latest = newest(group.deployments);
  if (
    latest &&
    latest.id !== chosen.id &&
    Date.parse(latest.createdAt) > Date.parse(chosen.createdAt) &&
    latest.state !== "READY"
  ) {
    caveats.push({
      code: "newer_deployment_not_ready",
      detail: `A newer deployment ${quoteData(latest.id, 40)} is ${quoteData(latest.state, 20)}.`,
    });
  }
  const sha = isSha(chosen.sha) ? chosen.sha : null;
  if (!sha)
    caveats.push({
      code: "deployed_sha_unknown",
      detail: "The deployment carries no Git commit SHA.",
    });
  return {
    id: chosen.id,
    sha,
    state: chosen.state,
    createdAt: chosen.createdAt,
    selection: marked.length ? "marked_current" : "latest_ready",
  };
}

function environmentIndex(snapshot: ReleaseSnapshot, caveats: Caveat[]) {
  const index = new Map<string, ReleaseEnvironment>();
  const duplicated = new Set<string>();
  for (const environment of snapshot.environments ?? []) {
    if (index.has(environment.name)) duplicated.add(environment.name);
    index.set(environment.name, environment);
  }
  for (const name of duplicated) {
    caveats.push({
      code: "duplicate_environment",
      detail: `Environment "${quoteData(name, 40)}" appears twice; its schema is treated as unverified.`,
    });
    const environment = index.get(name)!;
    index.set(name, { ...environment, appliedMigrations: null });
  }
  return index;
}

function ledgerEntry(
  snapshot: ReleaseSnapshot,
  group: Group,
  environment: ReleaseEnvironment | undefined,
  mainVersions: string[] | null,
  staleAfterHours: number,
): EnvironmentLedgerEntry {
  const caveats: Caveat[] = [];
  const reasons: string[] = [];
  const evidence: string[] = [];
  if (!environment)
    caveats.push({
      code: "environment_not_described",
      detail: "No environment record; its schema is unknown.",
    });

  const deployment = selectDeployment(group, caveats);
  const deployedSha = deployment?.sha ?? null;
  if (deployment) evidence.push(`deployment:${quoteData(deployment.id, 80)}`);
  const main = relationToMain(snapshot, deployedSha, caveats);
  if (main.relation === "main_ahead") reasons.push("main_ahead_of_deployed");
  if (main.relation === "diverged") reasons.push("deployed_diverged_from_main");
  if (main.relation === "deployed_ahead")
    reasons.push("deployed_ahead_of_main");
  if (main.relation === "unknown" && deployedSha)
    reasons.push("main_relation_unknown");

  const applied = environment?.appliedMigrations ?? null;
  let schema: EnvironmentLedgerEntry["schema"] = {
    status: "unverified",
    observedAt: null,
    appliedCount: null,
  };
  let appliedVersions: string[] | null = null;
  // History versions that stand for a repo migration of another version.
  const matchedHistoryVersions = new Set<string>();
  if (applied && Array.isArray(applied.versions)) {
    const recorded = new Set(applied.versions.map(String));
    // History rows recorded under another version still count by name.
    const byName = repoVersionsByName(snapshot);
    let byNameCount = 0;
    const names = Array.isArray(applied.names) ? applied.names : [];
    names.forEach((name, i) => {
      const version =
        typeof name === "string" ? byName.get(migrationName(name)) : undefined;
      if (!version) return;
      const historyVersion = String(applied.versions[i] ?? "");
      if (historyVersion && historyVersion !== version)
        matchedHistoryVersions.add(historyVersion);
      if (!recorded.has(version)) {
        recorded.add(version);
        byNameCount++;
      }
    });
    if (byNameCount)
      caveats.push({
        code: "applied_matched_by_name",
        detail: `${byNameCount} migrations were recorded under another version and matched by name.`,
      });
    // Pre-history migrations count only with cited schema evidence.
    const baseline = applied.baseline ?? null;
    if (baseline) {
      const usable =
        typeof baseline.throughVersion === "string" &&
        /^\d+$/.test(baseline.throughVersion) &&
        typeof baseline.evidence === "string" &&
        baseline.evidence.trim().length > 0;
      if (!usable)
        caveats.push({
          code: "baseline_rejected",
          detail:
            "A baseline was given without a numeric throughVersion and cited evidence; it was ignored.",
        });
      else {
        const before = recorded.size;
        for (const version of mainVersions ?? [])
          if (compareVersions(version, baseline.throughVersion) <= 0)
            recorded.add(version);
        for (const version of deployedShaVersions(snapshot, deployedSha))
          if (compareVersions(version, baseline.throughVersion) <= 0)
            recorded.add(version);
        caveats.push({
          code: "applied_by_baseline",
          detail: `${recorded.size - before} migrations up to ${quoteData(baseline.throughVersion, 20)} have no history rows and were taken as applied from cited schema evidence (${quoteData(baseline.evidence, 120)}, ${quoteData(baseline.verifiedAt, 30)}).`,
        });
        evidence.push(`baseline:${quoteData(baseline.evidence, 80)}`);
      }
    }
    appliedVersions = [...recorded].sort(compareVersions);
    const age = hoursBetween(applied.observedAt, snapshot.capturedAt);
    const stale = age === null || age > staleAfterHours;
    schema = {
      status: stale ? "stale" : "verified",
      observedAt: applied.observedAt ?? null,
      appliedCount: appliedVersions.length,
    };
    evidence.push(
      `migration_history:${group.environment}@${quoteData(applied.observedAt, 40)}`,
    );
    if (stale) {
      caveats.push({
        code: "schema_observation_stale",
        detail:
          age === null
            ? "The observation time is unreadable."
            : `Observed ${Math.round(age)} h before the snapshot (limit ${staleAfterHours} h).`,
      });
    }
  } else {
    reasons.push("applied_migrations_unverified");
  }

  const pendingFromMain: EnvironmentLedgerEntry["pendingFromMain"] =
    appliedVersions && mainVersions
      ? {
          status: "known",
          versions: minus(mainVersions, appliedVersions),
          count: minus(mainVersions, appliedVersions).length,
        }
      : { status: "unverified", versions: null, count: null };
  if (!mainVersions)
    caveats.push({
      code: "main_migrations_unknown",
      detail: "No migration list was given for main's SHA.",
    });
  if (pendingFromMain.count) reasons.push("migrations_pending_from_main");

  const deployedVersions = deployedSha
    ? migrationsAt(snapshot, deployedSha, caveats)
    : null;
  if (deployedSha && !deployedVersions) {
    caveats.push({
      code: "deployed_migrations_unknown",
      detail: `No migration list was given for the deployed SHA ${shortSha(deployedSha)}.`,
    });
  }
  const codeMissing =
    appliedVersions && deployedVersions
      ? minus(deployedVersions, appliedVersions)
      : null;
  const codeAheadOfSchema: EnvironmentLedgerEntry["codeAheadOfSchema"] =
    codeMissing
      ? {
          status: codeMissing.length ? "hazard" : "clear",
          missing: codeMissing,
        }
      : { status: "unverified", missing: null };
  if (codeAheadOfSchema.status === "hazard")
    reasons.push("code_ahead_of_schema");

  const promotionOfMain: EnvironmentLedgerEntry["promotionOfMain"] =
    pendingFromMain.versions === null
      ? { status: "unverified", missing: null }
      : {
          status: pendingFromMain.versions.length
            ? "needs_migrations_first"
            : "clear",
          missing: pendingFromMain.versions,
        };
  if (
    promotionOfMain.status === "needs_migrations_first" &&
    main.relation !== "identical"
  )
    reasons.push("promotion_needs_migrations_first");

  const appliedNotInRepo =
    appliedVersions && mainVersions
      ? minus(appliedVersions, mainVersions).filter(
          (v) => !matchedHistoryVersions.has(v),
        )
      : null;
  if (appliedNotInRepo?.length) reasons.push("applied_versions_not_in_main");

  const status: EnvironmentLedgerEntry["status"] =
    codeAheadOfSchema.status === "hazard"
      ? "hazard"
      : !deployment ||
          !deployedSha ||
          schema.status === "unverified" ||
          !mainVersions
        ? "unverified"
        : reasons.length ||
            schema.status === "stale" ||
            caveats.some((c) => c.code.startsWith("conflicting"))
          ? "attention"
          : "clear";

  const caseKey = `${group.environment}|${group.project}|${group.branch ?? ""}`;
  const body = {
    environment: quoteData(group.environment, 60),
    kind: environment?.kind ?? ("unknown" as const),
    project: quoteData(group.project, 80),
    branch: group.branch === null ? null : quoteData(group.branch, 120),
    deployment: deployment && {
      ...deployment,
      id: quoteData(deployment.id, 80),
      state: quoteData(deployment.state, 30),
    },
    deployedSha,
    main,
    schema,
    pendingFromMain,
    codeAheadOfSchema,
    promotionOfMain,
    appliedNotInRepo,
    status,
    reasonCodes: reasons,
    evidence,
    caveats,
  };
  return {
    caseKey,
    revision: stableHash(body).slice(0, 16),
    ...body,
    authorizedActions: [],
  };
}

function present(
  requirement: EvidenceRequirement,
  list: { kind: string; reference: string; observedAt?: string | null }[],
  capturedAt: string,
) {
  const match = list.find((item) => {
    if (
      item.kind !== requirement.kind ||
      typeof item.reference !== "string" ||
      !item.reference.trim()
    )
      return false;
    if (!requirement.maxAgeHours) return true;
    const age = item.observedAt
      ? hoursBetween(item.observedAt, capturedAt)
      : null;
    return age !== null && age >= 0 && age <= requirement.maxAgeHours;
  });
  return {
    kind: requirement.kind,
    description: requirement.description,
    maxAgeHours: requirement.maxAgeHours ?? null,
    present: Boolean(match),
    reference: match ? quoteData(match.reference, 200) : null,
  };
}

function checklist(
  snapshot: ReleaseSnapshot,
  ledger: EnvironmentLedgerEntry[],
): GateChecklistItem[] {
  const items: GateChecklistItem[] = (snapshot.gates ?? []).map((gate) => {
    const caveats: Caveat[] = [];
    const known = Object.hasOwn(GATE_EVIDENCE, gate.kind);
    const evidence = Array.isArray(gate.evidence) ? gate.evidence : [];
    const required = (known ? GATE_EVIDENCE[gate.kind] : []).map((r) =>
      present(r, evidence, snapshot.capturedAt),
    );
    const waiver = present(WAIVER_EVIDENCE, evidence, snapshot.capturedAt);
    const complete = required.every((r) => r.present);
    let status: GateChecklistItem["status"];
    if (!known) {
      status = "unknown_gate_kind";
      caveats.push({
        code: "unknown_gate_kind",
        detail:
          "The steward has no evidence rule for this gate; a founder must define one.",
      });
    } else if (gate.status === "waived") {
      status = waiver.present
        ? "waived_by_record"
        : "conflict_recorded_without_evidence";
    } else if (gate.status === "satisfied") {
      status = complete
        ? "recorded_satisfied"
        : "conflict_recorded_without_evidence";
    } else {
      status = complete
        ? "evidence_present_awaiting_founder"
        : "evidence_missing";
    }
    if (status === "conflict_recorded_without_evidence") {
      caveats.push({
        code: "recorded_status_lacks_evidence",
        detail: `Recorded as ${gate.status} without the evidence listed.`,
      });
    }
    return {
      gateId: quoteData(gate.id, 60),
      kind: quoteData(gate.kind, 60),
      title: quoteData(gate.title, 100),
      derived: false,
      recordedStatus: gate.status,
      status,
      requiredEvidence:
        gate.status === "waived" ? [...required, waiver] : required,
      caveats,
    };
  });

  for (const entry of ledger.filter(
    (e) => e.kind === "production" && e.promotionOfMain.status !== "clear",
  )) {
    const required = SCHEMA_FIRST.map((r) =>
      present(r, [], snapshot.capturedAt),
    );
    items.push({
      gateId: `derived:schema-before-promotion:${entry.caseKey}`,
      kind: "schema_before_promotion",
      title: `Apply main's migrations to ${quoteData(entry.environment, 30)} before promoting ${quoteData(entry.project, 40)}`,
      derived: true,
      recordedStatus: "not_recorded",
      status: "evidence_missing",
      requiredEvidence: required,
      caveats:
        entry.promotionOfMain.status === "unverified"
          ? [
              {
                code: "applied_migrations_unverified",
                detail:
                  "Pending migrations are unknown, so this gate cannot be judged clear.",
              },
            ]
          : [
              {
                code: "migrations_pending_from_main",
                detail: `${entry.promotionOfMain.missing?.length ?? 0} migrations in main are not applied.`,
              },
            ],
    });
  }
  return items;
}

function ledgerSummary(entry: EnvironmentLedgerEntry): string {
  const parts: string[] = [];
  parts.push(
    entry.deployment
      ? `Deployed ${shortSha(entry.deployedSha)} (${quoteData(entry.deployment.state, 12)}, ${quoteData(entry.deployment.createdAt, 30)}, ${entry.deployment.selection.replace("_", " ")}).`
      : "Deployed SHA unknown.",
  );
  const m = entry.main;
  parts.push(
    m.relation === "main_ahead"
      ? `main ${shortSha(m.sha)} is ${m.commitsAhead} commits ahead.`
      : m.relation === "identical"
        ? "Deployed commit equals main."
        : m.relation === "unknown"
          ? "Relation to main unverified."
          : `Relation to main: ${m.relation.replace("_", " ")} (${m.commitsAhead} ahead, ${m.commitsBehind} behind).`,
  );
  parts.push(
    entry.pendingFromMain.status === "known"
      ? `${entry.pendingFromMain.count} migrations in main not applied (observed ${quoteData(entry.schema.observedAt, 30)}${entry.schema.status === "stale" ? ", stale" : ""}).`
      : "Applied migrations unverified: pending count unknown, not zero.",
  );
  parts.push(
    entry.codeAheadOfSchema.status === "hazard"
      ? `Hazard: deployed code needs ${entry.codeAheadOfSchema.missing?.length} migrations this environment lacks (${entry.codeAheadOfSchema.missing?.slice(0, 4).join(", ")}${(entry.codeAheadOfSchema.missing?.length ?? 0) > 4 ? ", …" : ""}).`
      : entry.codeAheadOfSchema.status === "clear"
        ? "Deployed code's migrations are all applied."
        : "Code-ahead-of-schema unverified.",
  );
  if (entry.appliedNotInRepo?.length)
    parts.push(
      `${entry.appliedNotInRepo.length} applied versions have no file in main.`,
    );
  if (entry.caveats.length)
    parts.push(`Caveats: ${entry.caveats.map((c) => c.code).join(", ")}.`);
  parts.push(
    "Read-only observation; no deploy, promotion or migration was performed.",
  );
  return parts.join(" ");
}

function compareLink(
  snapshot: ReleaseSnapshot,
  entry: EnvironmentLedgerEntry,
): string | null {
  const repo = snapshot.repository;
  if (
    !repo ||
    !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) ||
    !entry.deployedSha ||
    !isSha(entry.main.sha)
  )
    return null;
  return `https://github.com/${repo}/compare/${entry.deployedSha}...${entry.main.sha}`;
}

export function analyzeRelease(
  snapshot: ReleaseSnapshot,
  options: ReleaseStewardOptions = {},
): ReleaseStewardReport {
  const staleAfterHours = options.staleAfterHours ?? 24;
  const caveats: Caveat[] = [];
  if (snapshot?.schemaVersion !== 1)
    caveats.push({
      code: "unsupported_schema_version",
      detail: "Snapshot schemaVersion is not 1.",
    });
  if (!Number.isFinite(Date.parse(snapshot?.capturedAt)))
    caveats.push({
      code: "captured_at_unreadable",
      detail: "Freshness cannot be judged.",
    });
  const mainSha = isSha(snapshot?.main?.sha) ? snapshot.main.sha : null;
  if (!mainSha)
    caveats.push({
      code: "main_sha_unknown",
      detail: "main's SHA is missing or malformed.",
    });
  const safe: ReleaseSnapshot = { ...snapshot, main: { sha: mainSha } };

  const environments = environmentIndex(safe, caveats);
  const mainVersions = migrationsAt(safe, mainSha, caveats);
  const ledger = groups(safe, environments).map((group) =>
    ledgerEntry(
      safe,
      group,
      environments.get(group.environment),
      mainVersions,
      staleAfterHours,
    ),
  );
  // An environment with no deployment still gets a row: its schema can lag main all the same.
  for (const environment of environments.values()) {
    if (!ledger.some((entry) => entry.environment === environment.name)) {
      ledger.push(
        ledgerEntry(
          safe,
          {
            environment: environment.name,
            project: "(none observed)",
            branch: null,
            deployments: [],
          },
          environment,
          mainVersions,
          staleAfterHours,
        ),
      );
    }
  }

  const items = checklist(safe, ledger);
  const proposals: RecordOutputProposal[] = ledger.map((entry) =>
    outputProposal({
      namespace: NAMESPACE,
      caseKey: entry.caseKey,
      revision: entry.revision,
      component: options.component,
      title: `Release ledger · ${entry.environment} · ${entry.project}${entry.branch ? ` · ${entry.branch}` : ""} · ${entry.status}`,
      summary: ledgerSummary(entry),
      source: compareLink(safe, entry),
    }),
  );
  const open = items.filter(
    (i) => i.status !== "recorded_satisfied" && i.status !== "waived_by_record",
  );
  proposals.push(
    outputProposal({
      namespace: NAMESPACE,
      caseKey: "gate-checklist",
      revision: stableHash(items).slice(0, 16),
      component: options.component,
      title: `Release gates · ${open.length} of ${items.length} need evidence or a founder`,
      summary:
        open
          .map(
            (i) =>
              `${i.title}: ${i.status.replace(/_/g, " ")}; missing ${
                i.requiredEvidence
                  .filter((r) => !r.present)
                  .map((r) => r.kind)
                  .join(", ") || "none"
              }.`,
          )
          .join(" ") || "No open gates in the snapshot.",
    }),
  );
  return {
    agent: "release-steward",
    capturedAt: snapshot?.capturedAt,
    ledger,
    checklist: items,
    proposals,
    caveats,
    authorizedActions: [],
    never: NEVER,
  };
}
