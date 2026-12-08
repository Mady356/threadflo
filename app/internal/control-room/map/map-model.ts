import type { Component, ComponentOrigin, ComponentRegistry } from "@/lib/living-map/component-workspace";
import type { ComponentGoal, ComponentWork } from "@/lib/living-map/component-workspace-server";

export type MapSnapshot = {
  registry: ComponentRegistry;
  notesAllowed: boolean;
  designFixture?: boolean;
  author: string | null;
  work: ComponentWork;
  origins: (ComponentOrigin & { executable: boolean })[];
};
export type Area = "map" | "improvements" | "history" | "connections";
const areaNames: Record<string, string> = {
  "module:masters": "Masters", "module:vision": "Vision", "module:bridge": "Bridge", "module:accounting": "Accounting",
};
export const areaName = (component: Pick<Component, "id" | "name">) => areaNames[component.id] ?? component.name;
export type Inspector = "overview" | "work" | "notes" | "evidence";
export const verificationLabel: Record<string, string> = {
  verified: "Verified evidence", failing: "Failing verification", stale: "Stale verification",
  insufficient: "Insufficient evidence", unverified: "Unverified",
};
export const implementationLabel = (component: Component) =>
  component.status === "implemented" ? "Implemented" : component.status === "partial" ? "Partially implemented" : "Implemented · disabled";

const active = new Set(["queued", "planning", "awaiting_approval", "executing", "verifying", "human_review"]);
export const activeGoal = (goal: ComponentGoal) => active.has(goal.status);
