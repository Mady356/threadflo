/**
 * Bounded loops for HQ jobs (docs/architecture/hq-shared-worker.md, "Loops"): "Keep going until it works". Pure and safe
 * for the browser. The limits and the test list are the same as in hq-mac/rounds.mjs, which checks them again on the Mac;
 * scripts/hq-work-tests.ts keeps the two equal. A loop never adds a task, a file or an approval, and never merges.
 */

export type Loop = { rounds: string; hours: string; until: string[] };
export const loopRounds = ["2", "3", "4", "5"], loopHours = ["1", "2", "3", "4"], loopSuites = 3;
export const defaultLoop: Loop = { rounds: "5", hours: "2", until: [] };
/** Repository tests a loop can wait for. Each needs no network, database, secret or browser. */
export const suites: Record<string, string> = {
  "test:canonical": "Canonical records", "test:gst-compliance": "GST compliance", "test:living-map": "HQ map", "test:production:contracts": "Production planning and transfers",
  "test:provider-normalizers": "Invoice reader formats", "test:reviewed-gst": "Reviewed GST invoices", "test:sales-refunds": "Sales refunds", "test:sales:v2:completion": "Sales completion",
  "test:sales:v2:fulfilment": "Sales fulfilment", "test:sales:v2:invoice-display": "Sales invoice display", "test:sales:v2:worklist": "Sales worklist",
  "test:smart-capture": "Smart capture", "test:surface": "Garment surface images", "test:workflow-corrections": "Workflow corrections", "test:zoho": "Zoho bridge",
};
const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** A loop inside the caps, rebuilt field by field, or null. */
export function readLoop(value: unknown): Loop | null {
  if (!isObject(value) || Object.keys(value).sort().join() !== "hours,rounds,until") return null;
  const { rounds, hours, until } = value;
  if (typeof rounds !== "string" || !loopRounds.includes(rounds) || typeof hours !== "string" || !loopHours.includes(hours) || !Array.isArray(until) ||
      until.length > loopSuites || new Set(until).size !== until.length || !until.every(name => typeof name === "string" && Object.hasOwn(suites, name))) return null;
  return { rounds, hours, until: [...until] as string[] };
}

const hoursText = (hours: string) => hours + (hours === "1" ? " hour" : " hours");
/** What the plan or the queued job says about the loop, for the job page. */
export const loopLimits = (loop: Loop) => `Up to ${loop.rounds} rounds or ${hoursText(loop.hours)}`;
export const loopChecks = (loop: Loop) => loop.until.length ? "Until these repository tests pass: " + loop.until.map(name => suites[name] + " (" + name + ")").join(", ") + "."
  : "Checked only by the example checks and the review: no repository test was chosen, so passing says little about how the app behaves.";
/** The loop a plan carries. The Mac adds its own sentence; the limits are read strictly. */
export function planLoop(plan: unknown): (Loop & { text: string }) | null {
  if (!isObject(plan) || !isObject(plan.loop)) return null;
  const { text, ...rest } = plan.loop, loop = readLoop(rest);
  return loop && { ...loop, text: typeof text === "string" ? text : "" };
}

// A suggestion from a chat travels as the last line of a job draft's details, in one fixed form. A founder sees it in
// the draft, and it only fills in the form: nothing is queued by it.
const suggestion = /(?:^|\n)Suggested loop: up to ([2-5]) rounds or ([1-4]) hours?(?:, until ([a-z0-9:-]+(?:, [a-z0-9:-]+)*) pass)?\.\s*$/;
export const suggestLoop = (loop: Loop) => `Suggested loop: up to ${loop.rounds} rounds or ${hoursText(loop.hours)}${loop.until.length ? ", until " + loop.until.join(", ") + " pass" : ""}.`;
/** Splits a draft's details into the founder's text and the suggested loop, if the last line is one HQ understands. */
export function draftLoop(detail: string | null): { detail: string | null; loop: Loop | null } {
  const found = detail?.match(suggestion);
  const loop = found ? readLoop({ rounds: found[1], hours: found[2], until: found[3]?.split(", ") ?? [] }) : null;
  return loop ? { detail: detail!.slice(0, found!.index).trim() || null, loop } : { detail, loop: null };
}

/** The rounds a job reported, oldest first, from its `round` events. Text only. */
export function loopRoundsOf(events: { kind: string; details: unknown; at: string }[]) {
  return events.flatMap(({ kind, details, at }) => {
    if (kind !== "round" || !isObject(details) || typeof details.round !== "string" || !/^[0-5]$/.test(details.round) || typeof details.of !== "string") return [];
    return [{ title: details.round === "0" ? "Before the first round" : `Round ${details.round} of ${details.of.slice(0, 2)}`, ok: details.outcome === "passed",
      text: typeof details.text === "string" ? details.text.slice(0, 300) : "", at }];
  });
}
