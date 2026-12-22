// Registered agent evaluations. Data only: the CLI resolves and runs the
// command locally; the engine never executes anything.

export type CaseSetVisibility = "disclosed" | "held-out";

export type EvaluationAdapter = {
  /** Value recorded in history and passed to the command. */
  readonly value: string;
  readonly role: "reference" | "control";
  readonly note: string;
};

export type RegisteredEvaluation = {
  readonly id: string;
  readonly ownerAgent: string;
  /** argv with placeholders `{adapter}` and `{report}`; run without a shell. */
  readonly command: readonly string[];
  readonly parser: "intelligence-acceptance-v1";
  readonly caseSet: CaseSetVisibility;
  readonly caseSetSource: readonly string[];
  readonly adapters: readonly EvaluationAdapter[];
};

export const EVALUATIONS: readonly RegisteredEvaluation[] = [
  {
    id: "intelligence-owner-questions",
    ownerAgent: "intelligence",
    command: [
      "node",
      "scripts/intelligence-acceptance/run.mjs",
      "--quiet",
      "--adapter",
      "{adapter}",
      "--json",
      "{report}",
    ],
    parser: "intelligence-acceptance-v1",
    // The questions, expected answers and fixtures are in the repository, so
    // any implementation can be tuned against them.
    caseSet: "disclosed",
    caseSetSource: [
      "docs/intelligence/acceptance-set.md",
      "scripts/intelligence-acceptance/run.mjs",
      "scripts/intelligence-acceptance/score.mjs",
      "fixtures/intelligence-acceptance",
    ],
    adapters: [
      {
        value: "oracle",
        role: "reference",
        note: "Independent recalculation; proves the expected answers are reachable.",
      },
      {
        value: "scripts/intelligence-acceptance/naive-adapter.mjs",
        role: "control",
        note: "Deliberately careless control; it must keep failing.",
      },
    ],
  },
];

export function findEvaluation(
  id: string,
  registry: readonly RegisteredEvaluation[] = EVALUATIONS,
): RegisteredEvaluation | null {
  return registry.find((evaluation) => evaluation.id === id) ?? null;
}

/** Substitute placeholders without a shell. Unknown placeholders are an error. */
export function resolveCommand(
  evaluation: RegisteredEvaluation,
  values: { adapter: string; report: string },
): string[] {
  return evaluation.command.map((part) =>
    part.replace(/\{([a-z]+)\}/g, (_match, key: string) => {
      if (key === "adapter") return values.adapter;
      if (key === "report") return values.report;
      throw new Error(`unknown placeholder {${key}}`);
    }),
  );
}
