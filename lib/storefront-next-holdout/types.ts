export type HoldoutTask = { id: string; store: string; objectiveText: string; coverage: string[] };
export type HoldoutFact = { id: string; source: string; assertion: string; binding: string };
export type HoldoutOracle = { id: string; expectedKind: string; requiredFacts: HoldoutFact[]; clarification?: string | null };
export type ManualItemAudit = {
  path: string; kind: "check" | "candidate" | "finding" | "conclusion" | "hard_condition";
  returnedStatus: string | null; expectedSemanticStatus: string | null;
  correct: boolean; applicable: boolean; identitySound: boolean; evidenceSound: boolean;
  reason: string; sourcePaths: string[];
};
export type ManualTaskAudit = {
  taskId: string; completeTaskPass: boolean; interpretationComplete: boolean;
  allHardConditionsAnswered: boolean; identitySound: boolean; outputSourceSound: boolean;
  outcomeSound: boolean; partialAnswer: boolean; reason: string; items: ManualItemAudit[];
};
