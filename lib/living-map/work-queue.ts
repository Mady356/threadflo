import { containsOrigin, type Component } from "./component-workspace";
import type { ComponentWork } from "./component-workspace-server";
import type { FounderActivity } from "./founder-activity";
import { componentReviews, type ReviewFeed } from "./github-changes";
import { journeyByComponent } from "./journeys";
import { componentAudit } from "./map-audit";
import { atlas } from "./atlas";

export function evidenceChanges(id: string, feed: ReviewFeed) {
  const entry = journeyByComponent[id];
  return entry ? componentReviews(entry, feed).filter(link => !link.inherited && link.changes.length) : [];
}

export function sessionDraft(id: string) {
  const audit = componentAudit(id);
  if (!audit) return;
  return {
    objective: atlas[id].proposed && audit.kind !== "Decision" ? "Do not implement this proposal. " + audit.action : audit.action,
    criteria: [
      audit.requirement,
      "Check the original evidence · " + audit.sources[0][1],
      audit.kind === "Decision" ? "Record the options, trade-offs and open owner decision. Do not implement."
        : "Record the tested revision, evidence, observed result and any remaining uncertainty. Use isolated test data.",
      "Leave approval, execution, publication and deployment to the founder.",
    ],
  };
}

export const sections = ["Review", "Assigned", "Sessions", "Notes", "Engineering", "Evidence"] as const;
export type Section = typeof sections[number];

export function queueRows(components: Component[], activity: FounderActivity, work: ComponentWork, feed: ReviewFeed) {
  return components.flatMap(item => {
    const id = item.id;
    const a = activity[id];
    if (!a || !Object.hasOwn(atlas, id)) return [];
    const changes = evidenceChanges(id, feed);
    const goals = work.available ? work.goals.filter(goal => containsOrigin(item, goal.origin)
      && (!["completed", "cancelled"].includes(goal.status) || goal.followUp?.state === "awaiting_integration")) : [];
    const flags: Section[] = [];
    if (a.pending) flags.push("Review");
    if (a.assignments) flags.push("Assigned");
    if (a.sessions) flags.push("Sessions");
    if (a.notes) flags.push("Notes");
    if (goals.length) flags.push("Engineering");
    if (changes.length || item.state === "stale" || item.state === "failing") flags.push("Evidence");
    const name = journeyByComponent[id]?.name ?? atlas[id].name;
    return [{ id, name, a, changes, goals, flags, state: item.state }];
  }).sort((a, b) => b.a.pending - a.a.pending || b.changes.length - a.changes.length
    || b.a.assignments - a.a.assignments || b.a.notes - a.a.notes || a.name.localeCompare(b.name));
}
export type QueueRow = ReturnType<typeof queueRows>[number];
