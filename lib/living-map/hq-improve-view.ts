import { plansPullRequest } from "./hq-delivery";
import { jobSize } from "./hq-job-size";
import type { ShipChecks } from "./hq-ship";

/**
 * HQ improves itself (docs/architecture/hq-improve.md): the rules for what HQ may do without a founder's press, and its
 * words on a page. Pure: the server, the browser and the tests use the same functions.
 *
 * Decided by Maadhavan on 26 December 2026. A founder switches it on in HQ and names their own Mac. What holds:
 *  - HQ approves only what `ownPlan` allows and merges only what `ownMerge` allows. Everything else waits for a founder.
 *  - It merges only screens on a short list (`ownScreens`), so never money, stock, sign-in, the database or settings, and
 *    never the files that hold these rules.
 *  - A merge rebuilds HQ. It never releases the merchant app: that stays a founder's own step.
 */

/** HQ itself, where a founder's id stands in a job: it approved the plan, or merged. It is no account and cannot sign in. */
export const hqItself = "5e1f5e1f-5e1f-4e1f-8e1f-5e1f5e1f5e1f";
export const improveFile = "supabase/hq/023_improvements.sql";

export const improveModes = ["off", "suggest", "run"] as const;
export type ImproveMode = (typeof improveModes)[number];
export const isImproveMode = (value: unknown): value is ImproveMode => (improveModes as readonly unknown[]).includes(value);

export const ownLimits = {
  /** Jobs HQ builds by itself in one day in India. */ builds: 2,
  /** What one of them may change. The Mac counts both when it checks the pull request. */ files: 3, lines: 120,
  /** How often HQ looks again while GitHub's own checks run, and how long it waits in between. */ looks: 4, minutes: 10,
  /** Plans of HQ that may wait for a founder before HQ starts no more. */ waiting: 3,
  /** A night's look, or a build, that takes longer is given up. */ hours: 3,
  /** An agent looks for something small itself on the same screens only this often. */ searchDays: 14,
} as const;
/** What HQ keeps and shows. */
export const improveLimits = { ideas: 3, lessons: 5, live: 40, ideaDays: 21, title: 90, why: 250, change: 380, lesson: 200, because: 200, summary: 300, note: 300 } as const;

type Json = Record<string, unknown>;
const object = (value: unknown): Json | null => value && typeof value === "object" && !Array.isArray(value) ? value as Json : null;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const isId = (value: unknown): value is string => typeof value === "string" && uuid.test(value);

/** What HQ writes into the packet of a job it starts by itself. A packet never changes, and an older Mac app ignores it. */
export type ImproveMark = { /** The founder whose permission it runs under. */ by: string; /** Their Mac: no other gets the job. */ mac: string; night: string; idea: string | null };
export function improveMark(value: unknown): ImproveMark | null {
  const mark = object(value);
  return mark && isId(mark.by) && isId(mark.mac) && isId(mark.night) && (mark.idea === null || isId(mark.idea)) ? { by: mark.by, mac: mark.mac, night: mark.night, idea: mark.idea } : null;
}

// ------------------------------------------------------------------ What HQ may change by itself

// Screens people reach. A page or a layout under app/ can read data and decide who gets in, so it is not one of them; the
// other folders of components/ are what every screen shares, or old pages that now lead elsewhere (lib/threadflo/routes.ts).
const screens = /^components\/(?:threadflo|passport|vision)\/(?:[\w.@()[\] -]+\/)*[\w.@()[\] -]+\.(?:tsx|css)$/;
// HQ's own pages that only show something. Never the ones that approve, connect, sign in or explain what HQ may do.
const hqPages = /^app\/internal\/control-room\/map\/(?:atlas-index|audit-index|github-changes|journey-(?:detail|map))(?:\.module\.css|\.tsx)$/;
// Beside the lists of hq-job-size.ts, which name money, stock, sign-in, the database and server code: what else waits for a founder.
const never = [
  // Selling, stock and money, where no word of that list says so.
  /cart|retail|receiv|issue|transfer|movement|quantit|rates?(?![a-z])|advance|bill|deliver|demand|fulfil|advertis|eway|vyapar|(?:^|\/)erp(?:\/|-)|import|fromfile|remov|delet/i,
  // What is printed, scanned or sent to someone, and other companies' accounts.
  /label|print|qr|scan|whatsapp|connect|integration|bridge|online-?agent/i,
  // Who comes in, the people who work there, what a business set, and what a phone keeps offline.
  /guard|admin|consent|sign-?in|join|team|employee|register|setup|settings|businessdetails|coderules|pwa|offline|monitor|diagnostic/i,
  // What every screen shares, pages that are not the product, and tests.
  /shell|sidebar|navigation|bottomnav|foundation|redesign|prototype|(?:^|\/)(?:ui|approved|corrections|workflows|threadflo|more)\.(?:tsx|css)$|design-review|demo|marketing|\.(?:test|spec|stories)\./i,
];

/** Why HQ may not build a change of these files by itself, in words that follow "it", or null when it may. */
export function ownFiles(files: string[]): string | null {
  if (!files.length) return "names no file";
  if (files.some(file => !screens.test(file) && !hqPages.test(file))) return "changes something other than screens and styles";
  if (files.some(file => never.some(list => list.test(file)))) return "touches a screen HQ leaves to a founder: selling, stock, labels, messages, connections, settings, menus or who comes in";
  return files.length > ownLimits.files ? "changes more than " + ownLimits.files + " files" : null;
}

/** Whether every file of this plan is on the list HQ may merge by itself (`ownScreens`). */
export const onOwnList = (plan: unknown) => { const files = planFiles(object(plan)); return files.length > 0 && files.every(file => listed.has(file)); };
const planFiles = (plan: Json | null) => (Array.isArray(plan?.tasks) ? plan.tasks : []).flatMap(task => object(task)?.files as string[] ?? []);

/**
 * Whether HQ may approve this plan by itself: null, or why a founder has to, in words that begin with "it". It has to be
 * small by HQ's own rule (`jobSize`; the Mac judges the plan it derived again by the same rule), end in a pull request,
 * run once, and change only screens and styles. A judge job only reads. Building it merges nothing: see `ownMerge`.
 */
export function ownPlan(value: unknown): string | null {
  const size = jobSize(value), plan = object(value);
  if (size.size !== "small" || !plan) return size.reason;
  if (plan.format === "threadflo-hq-mac/assess/1") return null;
  if (plan.format !== "threadflo-hq-mac/v5-objective/1" || !Array.isArray(plan.tasks)) return "it is not a kind of job HQ runs by itself";
  if (plan.loop !== undefined) return "it repeats until something passes";
  if (!plansPullRequest(plan)) return "it would not end in a pull request";
  const why = ownFiles(planFiles(plan));
  return why && "it " + why;
}

/** wait: HQ looks again in a few minutes. leave: a founder decides, and this says why. */
export type OwnMerge = { do: "merge" } | { do: "wait" | "leave"; reason: string };
/**
 * Whether HQ may merge a pull request it built, after the Mac checked it on top of main (types, lint and the tests that
 * use its files). Every file has to be on the list, the review has to be clean, GitHub's own checks have to pass, and the
 * change has to be small in fact.
 */
export function ownMerge(plan: unknown, candidate: unknown, checks: ShipChecks, looks = 0): OwnMerge {
  const patches = object(object(candidate)?.receipt)?.patches, { github } = checks;
  const leave = (reason: string): OwnMerge => ({ do: "leave", reason }), wait = (reason: string): OwnMerge => looks < ownLimits.looks ? { do: "wait", reason } : leave(reason);
  if (!onOwnList(plan)) return leave("other_screen");
  // Every row is one reviewed patch: passed, with no open point, by another agent than the one that built it.
  if (!Array.isArray(patches) || !patches.length || !patches.every(row => { const patch = object(row); return patch?.verdict === "pass" && !patch.open && typeof patch.reviewer === "string" && patch.reviewer !== patch.builder; })) return leave("review_open");
  if (checks.files > ownLimits.files || checks.added + checks.removed > ownLimits.lines) return leave("too_big");
  if (github.failed) return leave("github_failed");
  if (github.running) return wait("github_running");
  return github.passed ? { do: "merge" } : wait("github_none");
}
/** Steps that went wrong for a passing reason: HQ checks again by itself instead of asking a founder. */
export const passingTroubles = ["main_moving", "github_unreachable", "merge_expired"];

const ownReasons: Record<string, string> = {
  other_screen: "it changes a screen that is not on the list HQ may merge by itself",
  review_open: "the reviewer did not pass all of it",
  too_big: "it changes more than " + ownLimits.files + " files or " + ownLimits.lines + " lines",
  github_failed: "one of GitHub’s own checks failed",
  github_running: "GitHub’s own checks did not finish in time",
  github_none: "GitHub ran no check on it",
  founder_approved: "a founder approved its plan, so a founder merges it",
  founder_asked: "a founder took it over",
  switched_off: "HQ may not run improvements by itself any more",
  held: "HQ had stopped improving itself",
  another_first: "HQ was not live yet with the change before it",
};
const waitReasons: Record<string, string> = { github_running: "GitHub’s own checks are still running", github_none: "GitHub has not started its own checks yet", another_first: "HQ is not live yet with the change before it" };
/** Why HQ left a pull request to a founder, in words that follow "because"; or, while it waits, what it waits for. */
export const ownReason = (code: string | null | undefined, waiting = false) => !code ? "HQ gave no reason" : waiting && Object.hasOwn(waitReasons, code) ? waitReasons[code]
  : Object.hasOwn(ownReasons, code) ? ownReasons[code] : code.replaceAll("_", " ");

// ------------------------------------------------------------------ When HQ stops by itself

/** What a founder reads when HQ stopped improving itself: what happened, and what to do before starting it again. */
export function heldText(reason: string): { what: string; next: string } {
  switch (reason) {
    case "deployment_failed": return { what: "HQ did not come up after a change HQ merged by itself. HQ still runs the version before it.", next: "Undo that pull request on GitHub, or fix it. Then start HQ’s improvements again." };
    case "two_stopped": return { what: "Two of HQ’s own changes in a row stopped before they were done.", next: "Look why, then start HQ’s improvements again." };
    case "mac_declined": return { what: "HQ’s job was not confirmed on the Mac.", next: "On that Mac switch on “Run small jobs without asking” in the HQ menu. Then start HQ’s improvements again." };
    default: return { what: "HQ stopped: " + reason.replaceAll("_", " ") + ".", next: "Look at the job, then start HQ’s improvements again." };
  }
}

// ------------------------------------------------------------------ What HQ asks an agent to do

const inFolder = (folder: string, files: string) => files.split(" ").map(file => folder + file);
/**
 * The screens and styles HQ may merge by itself, for each part. Chosen by reading them on 26 December 2026: people reach
 * them; they save and send nothing; they decide nothing about who sees what, and work out no price, tax or stock; and no
 * screen for selling, buying, stock or bills uses them. That is why this is a list and not a rule about names: Search
 * hides records by role, and many screens with a harmless name save prices, pieces or contacts. A founder makes it longer.
 */
export const ownScreens: Record<string, readonly string[]> = {
  "module:production": inFolder("components/threadflo/", "ProductionRecords.tsx ProductionSource.tsx production/production-home.css production/production-records.css"),
  "module:intelligence": inFolder("components/threadflo/intelligence/", "HistoryDrawer.tsx creative.css explore.css intelligence.css"),
  "technology:founder-hq": inFolder("app/internal/control-room/map/", "atlas-index.tsx atlas-index.module.css audit-index.tsx audit-index.module.css github-changes.tsx github-changes.module.css journey-detail.tsx journey-detail.module.css journey-map.tsx journey-map.module.css"),
};
const listed: ReadonlySet<string> = new Set(Object.values(ownScreens).flat());

/** The parts whose small suggestions HQ builds by itself, and where their screens are. It merges what `ownScreens` allows; the rest waits for a founder's Merge. */
export const ownPlaces: Record<string, string> = {
  "module:production": "components/threadflo/production/", "workflow:production.orders": "components/threadflo/production/", "workflow:production.workspace": "components/threadflo/production/",
  "module:masters": "components/threadflo/ (contacts, customers, places and items)", "workflow:masters.item-catalogue": "components/threadflo/ItemMasterV2.tsx and components/passport/",
  "workflow:inventory.product-search": "components/threadflo/Search.tsx", "module:intelligence": "components/threadflo/intelligence/", "workflow:intelligence.ask": "components/threadflo/intelligence/",
  "workflow:intelligence.reports": "components/threadflo/intelligence/", "module:vision": "components/vision/", "workflow:vision.garment-analysis": "components/vision/",
  "technology:founder-hq": "app/internal/control-room/map/ (the map and item pages)",
};
/** Where an agent looks for something small itself: each place once. */
export const searchParts = ["module:production", "module:masters", "workflow:masters.item-catalogue", "workflow:inventory.product-search", "module:intelligence", "module:vision", "technology:founder-hq"];
const looksOnly = "Change only what people see. No shared styles or menus, nothing about selling, stock, labels, messages, settings or sign-in. Do not change what is saved, calculated or sent, or who may do what. Follow the design the screen already has.";
/** The words of a job made from a suggestion. A small one also names its limits, so the planner does not choose a file HQ may not change. */
export const ideaObjective = (idea: { title: string; change: string; small: boolean; component: string }) =>
  [idea.title, idea.change, ...(idea.small ? ["Keep it small: change at most two existing .tsx or .css files in " + (ownPlaces[idea.component] ?? "components/") + ". " + looksOnly] : [])].join("\n");
/** The words of a day's own search. Where HQ may merge something, only that is searched, so that what comes of it can go in by itself. */
export const searchObjective = (name: string, component: string) => {
  const files = ownScreens[component], folder = files?.[0].slice(0, files[0].lastIndexOf("/") + 1);
  return [`Find and fix one small thing on the screens of ${name}`,
    "Read them and choose what helps the people using them most: an unclear label, a message that does not say what to do, something cut off on a phone, or something a keyboard or screen reader cannot use. Say in the goal what was wrong.",
    files ? `Change at most two of these files and no other, all in ${folder}: ${files.map(file => file.slice(folder.length)).join(", ")}.` : "Change at most two existing .tsx or .css files in " + ownPlaces[component] + ".", looksOnly].join("\n");
};

// ------------------------------------------------------------------ What the page shows

export type ImproveIdea = { id: string; component: string; title: string; why: string; change: string; small: boolean; at: string };
export type ImproveLesson = { id: string; component: string | null; text: string; because: string; seen: number; at: string };
/** A job HQ started by itself that changes something. `state`: where it stands, in the words of `ownState`. */
export type ImproveChange = { goal: string; component: string; title: string; at: string; state: OwnState; reason: string | null; number: number | null; url: string | null };
/** One look. `queued`: no Mac took it yet; `problem`: what went wrong, as a sentence; `summary`: what a model wrote about it. */
export type ImproveNight = { id: string; day: string; asked: boolean; component: string | null; look: string | null; state: "looking" | "reading" | "done"; queued: boolean; problem: string | null; summary: string | null; startedAt: string; finishedAt: string | null };
export type ImproveView = { state: "ready"; mode: ImproveMode; /** Who set it. */ by: string | null; at: string | null; mac: { id: string; name: string } | null;
    held: { reason: string; at: string; goal: string | null } | null; /** The Macs this founder may choose: those they enrolled. */ macs: { id: string; name: string }[];
    /** The look that runs, and the last one that ended. */ now: ImproveNight | null; last: ImproveNight | null; ideas: ImproveIdea[]; changes: ImproveChange[]; lessons: ImproveLesson[];
    /** HQ is on something of its own, so a new look has to wait. */ busy: boolean; /** So many of its changes wait for a founder that it starts no more. */ full: boolean; /** Whether this HQ can ask a model to read results. */ model: boolean }
  | { state: "unstored" | "unavailable" };

export type OwnState = "working" | "plan" | "review" | "merged" | "live" | "broken" | "closed" | "stopped";
export const ownStates: Record<OwnState, { label: string; tone: "ok" | "warn" | "accent" | "neutral" }> = {
  working: { label: "In work", tone: "accent" }, plan: { label: "Its plan waits for you", tone: "warn" }, review: { label: "Waits for you", tone: "warn" },
  merged: { label: "Merged", tone: "ok" }, live: { label: "Merged", tone: "ok" }, broken: { label: "HQ did not come up", tone: "warn" },
  closed: { label: "Not merged", tone: "neutral" }, stopped: { label: "Stopped", tone: "neutral" },
};

const errors: Record<string, string> = {
  improve_unstored: "Not set up yet: the HQ database has no place for this.", mac_required: "Choose a Mac that is enrolled with your own account.", improve_off: "Switch it on first.",
  improve_held: "HQ stopped improving itself. Start it again first.", already_looking: "HQ is still busy with something of its own, or every part has an open job already.",
  unknown_idea: "This suggestion is already a job, or was put away.", unknown_lesson: "This lesson is already gone.",
};
/** A refusal of the improvements' own address, in words, or null when it is one every HQ page knows. */
export const improveErrorText = (code: string) => Object.hasOwn(errors, code) ? errors[code] : null;

export const modeText: Record<ImproveMode, { name: string; text: string }> = {
  off: { name: "Off", text: "Nothing starts by itself." },
  suggest: { name: "Suggest", text: "Once a day HQ judges one part of the app on your Mac, changes nothing, and suggests improvements here. You decide what is built." },
  run: { name: "Suggest and run small ones", text: "Once a day HQ judges one part of the app on your Mac and suggests improvements here. It also builds small ones by itself, at most " + ownLimits.builds + " a day, and merges those that change only screens on its list. Never money, stock, sign-in, the database or settings. The rest waits for your Merge, and shops get nothing before your next release." },
};
