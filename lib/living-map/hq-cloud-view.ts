import { deliveryBase, deliveryRepository, isObject } from "./hq-delivery";

/**
 * Cloud jobs (docs/architecture/hq-cloud.md): HQ jobs that Claude plans and builds in a cloud session instead of on a Mac.
 * Pure: safe for the browser.
 */
export const cloudFormat = "threadflo-hq-cloud/build/1";
/** The queue's name for the cloud, in the place where a Mac's id stands. It is not an enrolled Mac and has no usable secret. */
export const cloudDevice = "c10dc10d-c10d-4c10-8c10-c10dc10dc10d";
export const cloudName = "Claude in the cloud";
export const cloudBranch = (goal: string) => "claude/hq-job-" + goal.slice(0, 8).toLowerCase();
export const cloudMinutes = { plan: 60, build: 240 } as const;
export const isCloudPlan = (plan: unknown) => isObject(plan) && plan.format === cloudFormat;
export const cloudSteps = ["Prompt", "Plan", "Approved in HQ", "Starts in the cloud", "Run", "Pull request"] as const;
export const cloudEnds = (branch: string) => `A DRAFT pull request from ${branch} against ${deliveryBase} of ${deliveryRepository}. HQ checks on GitHub that it changes only the files above. Nothing is merged: a founder reviews it and merges it on GitHub.`;

const sessionUrl = /^https:\/\/claude\.ai\/code\/session_[A-Za-z0-9]{8,64}$/;
export const cloudSession = (value: unknown) => typeof value === "string" && sessionUrl.test(value) ? value : null;
/** The newest cloud session of a job, from its events. */
export function lastSession(events: { kind: string; details: unknown }[]) {
  const row = events.findLast(event => event.kind === "cloud_session");
  return isObject(row?.details) ? cloudSession(row.details.url) : null;
}

/**
 * Whether a founder asked for the cloud, in plain words that cannot be about something else: "cloud: …" or "in the cloud: …"
 * at the start, or "build it in the cloud". The last word counts: "run it on a Mac" takes it back. Null: nothing was said.
 */
export function asksCloud(texts: string[]): boolean | null {
  let asked: boolean | null = null;
  for (const text of texts) {
    if (/^\s*(?:in the )?cloud\s*[:,–-]\s*\S/i.test(text) || /\b(?:run|build|do|make) (?:it|this|that|this one) in the cloud\b/i.test(text)) asked = true;
    if (/\b(?:run|build|do|make) (?:it|this|that|this one) on (?:a|my|the) mac\b/i.test(text)) asked = false;
  }
  return asked;
}
