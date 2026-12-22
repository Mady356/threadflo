// Re-checks machine-checkable evidence against a supplied repository view.
// Pure: the view is a file list plus a content lookup supplied by the caller.

export type RepositoryView = {
  /** Repository-relative file paths (e.g. `git ls-files`). */
  readonly files: readonly string[];
  /** File contents, or null when unreadable or not supplied. */
  readonly read: (path: string) => string | null;
};

export type CheckKind =
  | "path"
  | "anchor"
  | "link"
  | "text"
  | "script"
  | "test_path"
  | "source_path"
  | "pattern"
  | "verification";

export type CheckResult = "pass" | "fail" | "unknown";

export type EvidenceCheck = {
  kind: CheckKind;
  ref: string;
  /** `finding`, `capability:<id>` or `resolution_check:<id>`. */
  origin: string;
  result: CheckResult;
  detail: string;
};

/** A curated literal check whose pass confirms a recorded resolution. */
export type ResolutionCheck = {
  readonly id: string;
  readonly path: string;
  /** Literal text, not a regular expression. */
  readonly text: string;
  readonly expect: "present" | "absent";
  readonly basis: string;
};

export type VerificationState =
  | "current_pass"
  | "current_failure"
  | "stale"
  | "missing"
  | "history_unavailable";

export type LinkedCapability = {
  readonly id: string;
  readonly owner: string;
  readonly critical: boolean;
  readonly findings: readonly string[];
  readonly source: readonly string[];
  readonly tests: readonly (
    | { readonly script: string; readonly paths: readonly string[] }
    | { readonly command: string; readonly paths: readonly string[] }
  )[];
};

/** Structural kinds: a failure means the cited evidence no longer exists. */
export const STRUCTURAL_KINDS: readonly CheckKind[] = [
  "path",
  "anchor",
  "script",
  "test_path",
  "source_path",
];

const REPO_PATH = /^[A-Za-z0-9_.@-][A-Za-z0-9_./@[\]-]*$/;

export function repositoryIndex(view: RepositoryView) {
  const files = new Set(view.files);
  const directories = new Set<string>();
  for (const file of view.files) {
    const parts = file.split("/");
    for (let i = 1; i < parts.length; i++)
      directories.add(parts.slice(0, i).join("/"));
  }
  let scripts: Record<string, unknown> | null | undefined;
  return {
    hasFile: (path: string) => files.has(path),
    exists: (path: string) => files.has(path) || directories.has(path),
    read: (path: string) => (files.has(path) ? view.read(path) : null),
    /** package.json scripts; null when package.json is missing or unreadable. */
    scripts(): Record<string, unknown> | null {
      if (scripts !== undefined) return scripts;
      scripts = null;
      const text = files.has("package.json") ? view.read("package.json") : null;
      if (text === null) return scripts;
      try {
        const parsed: unknown = JSON.parse(text);
        const value =
          parsed && typeof parsed === "object"
            ? (parsed as { scripts?: unknown }).scripts
            : null;
        if (value && typeof value === "object")
          scripts = value as Record<string, unknown>;
      } catch {
        scripts = null;
      }
      return scripts;
    },
  };
}
export type RepositoryIndex = ReturnType<typeof repositoryIndex>;

/** GitHub-style heading slug. */
export function headingSlug(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
}

function anchors(markdown: string): Set<string> {
  const out = new Set<string>();
  const seen = new Map<string, number>();
  for (const line of markdown.split("\n")) {
    const match = /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
    if (!match) continue;
    const slug = headingSlug(match[1]);
    const count = seen.get(slug) ?? 0;
    seen.set(slug, count + 1);
    out.add(count ? `${slug}-${count}` : slug);
  }
  for (const match of markdown.matchAll(/<a\s+(?:name|id)="([^"]+)"/g))
    out.add(match[1]);
  return out;
}

const safePath = (path: string) =>
  REPO_PATH.test(path) &&
  !path.startsWith("/") &&
  !path.split("/").some((part) => part === ".." || part === "");

/** One cited evidence string from the backlog. */
export function checkCitedEvidence(
  value: string,
  repo: RepositoryIndex,
): EvidenceCheck[] {
  const origin = "finding";
  const ref = value.slice(0, 300);
  if (/^https?:\/\//i.test(value))
    return [
      {
        kind: "link",
        ref,
        origin,
        result: "unknown",
        detail: "external_not_rechecked_offline",
      },
    ];
  const [path, anchor, ...extra] = value.split("#");
  if (!path || extra.length || !safePath(path) || !/[./]/.test(path))
    return [
      {
        kind: "text",
        ref,
        origin,
        result: "unknown",
        detail: "not_machine_checkable",
      },
    ];
  const exists = repo.exists(path);
  const checks: EvidenceCheck[] = [
    {
      kind: "path",
      ref: path,
      origin,
      result: exists ? "pass" : "fail",
      detail: exists ? "present" : "path_not_in_repository",
    },
  ];
  if (anchor !== undefined && exists) {
    const text = repo.hasFile(path) ? repo.read(path) : null;
    if (text === null)
      checks.push({
        kind: "anchor",
        ref,
        origin,
        result: "unknown",
        detail: "content_unreadable",
      });
    else {
      const found = anchors(text).has(anchor);
      checks.push({
        kind: "anchor",
        ref,
        origin,
        result: found ? "pass" : "fail",
        detail: found ? "heading_present" : "heading_not_found",
      });
    }
  }
  return checks;
}

export function checkCapability(
  capability: LinkedCapability,
  repo: RepositoryIndex,
): EvidenceCheck[] {
  const origin = `capability:${capability.id}`;
  const checks: EvidenceCheck[] = [];
  const pathCheck = (kind: CheckKind, path: string): EvidenceCheck => {
    if (!safePath(path))
      return {
        kind,
        ref: path,
        origin,
        result: "unknown",
        detail: "not_machine_checkable",
      };
    const ok = repo.exists(path);
    return {
      kind,
      ref: path,
      origin,
      result: ok ? "pass" : "fail",
      detail: ok ? "present" : "path_not_in_repository",
    };
  };
  const scripts = repo.scripts();
  for (const test of capability.tests) {
    if ("script" in test) {
      checks.push(
        scripts === null
          ? {
              kind: "script",
              ref: test.script,
              origin,
              result: "unknown",
              detail: "package_scripts_unreadable",
            }
          : typeof scripts[test.script] === "string"
            ? {
                kind: "script",
                ref: test.script,
                origin,
                result: "pass",
                detail: "script_defined",
              }
            : {
                kind: "script",
                ref: test.script,
                origin,
                result: "fail",
                detail: "script_not_defined",
              },
      );
    }
    for (const path of test.paths) checks.push(pathCheck("test_path", path));
  }
  for (const path of capability.source)
    checks.push(pathCheck("source_path", path));
  return checks;
}

export function checkResolution(
  check: ResolutionCheck,
  repo: RepositoryIndex,
): EvidenceCheck {
  const origin = `resolution_check:${check.id}`;
  const ref = `${check.path} ${check.expect} ${JSON.stringify(check.text)}`;
  if (!safePath(check.path) || !repo.hasFile(check.path))
    return {
      kind: "pattern",
      ref,
      origin,
      result: "unknown",
      detail: "file_not_in_view",
    };
  const text = repo.read(check.path);
  if (text === null)
    return {
      kind: "pattern",
      ref,
      origin,
      result: "unknown",
      detail: "content_unreadable",
    };
  const present = text.includes(check.text);
  const ok = check.expect === "present" ? present : !present;
  return {
    kind: "pattern",
    ref,
    origin,
    result: ok ? "pass" : "fail",
    detail: ok ? "matches_expected" : "contradicts_expected",
  };
}

export function checkVerification(
  capabilityId: string,
  state: VerificationState | undefined,
): EvidenceCheck | null {
  if (state === undefined) return null;
  const origin = `capability:${capabilityId}`;
  const result: CheckResult =
    state === "current_pass"
      ? "pass"
      : state === "current_failure"
        ? "fail"
        : "unknown";
  return {
    kind: "verification",
    ref: capabilityId,
    origin,
    result,
    detail: state,
  };
}
