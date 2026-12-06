import type { Component, ComponentOrigin, ComponentRegistry } from "@/lib/living-map/component-workspace";
import type { ComponentGoal, ComponentWork } from "@/lib/living-map/component-workspace-server";

export type MapSnapshot = {
  registry: ComponentRegistry;
  notesAllowed: boolean;
  author: string | null;
  work: ComponentWork;
  origins: (ComponentOrigin & { executable: boolean })[];
};
export type Area = "map" | "improvements" | "history";
export type Inspector = "overview" | "work" | "notes" | "evidence";
export const verificationLabel: Record<string, string> = {
  verified: "Verified evidence", failing: "Failing verification", stale: "Stale verification",
  insufficient: "Insufficient evidence", unverified: "Unverified",
};
export const implementationLabel = (component: Component) =>
  component.status === "implemented" ? "Implemented" : component.status === "partial" ? "Partially implemented" : "Implemented · disabled";

const reviewStates = new Set(["awaiting_approval", "human_review"]);
const active = new Set(["queued", "planning", "awaiting_approval", "executing", "verifying", "human_review"]);
export const activeGoal = (goal: ComponentGoal) => active.has(goal.status);

export function goalGroup(goal: ComponentGoal) {
  if (goal.followUp?.state === "verified") return "Verified results";
  if (reviewStates.has(goal.status) || (goal.status === "completed" && goal.followUp?.state === "awaiting_integration")) return "Ready for review";
  if (goal.blockedBy || ["failed", "blocked", "paused", "handoff"].includes(goal.status)) return "Needs attention";
  return activeGoal(goal) ? "In progress" : "Recorded work";
}
