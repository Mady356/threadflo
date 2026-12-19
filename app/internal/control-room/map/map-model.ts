import type { FounderActivity } from "@/lib/living-map/founder-activity";
import type { FounderToday } from "@/lib/living-map/founder-feed";
import type { Component, ComponentOrigin, ComponentRegistry } from "@/lib/living-map/component-workspace";
import type { ComponentGoal, ComponentWork } from "@/lib/living-map/component-workspace-server";

import type { ApprovedAssessment, ItemGoal } from "@/lib/living-map/scoped-session";

export type MapSnapshot = {
  registry: ComponentRegistry;
  activity?: FounderActivity;
  today?: FounderToday;
  checkedAt?: string;
  notesAllowed: boolean;
  designFixture?: boolean;
  assessments: Record<string, ApprovedAssessment>;
  itemGoals?: Record<string, ItemGoal>;
  author: string | null;
  work: ComponentWork;
  origins: (ComponentOrigin & { executable: boolean })[];
};
export type Area = "map" | "improvements" | "history" | "connections" | "relationships" | "designs" | "audit";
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
  component.status === "proposed" ? "Proposed" : component.status === "implemented" ? "Implemented" : component.status === "partial" ? "Partially implemented" : "Implemented · disabled";

const active = new Set(["queued", "planning", "awaiting_approval", "executing", "verifying", "human_review"]);
export const activeGoal = (goal: ComponentGoal) => active.has(goal.status);
