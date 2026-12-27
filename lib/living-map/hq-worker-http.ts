import { after, NextRequest, NextResponse } from "next/server";
import type { Pool } from "pg";
import { engineeringResponseHeaders as headers, readEngineeringCommand } from "@/lib/observability/engineering-http";
import { hostedHqConfig } from "@/lib/observability/hosted-hq-config";
import { isOperator, operatorIds } from "@/lib/observability/operators";
import { hostedDatabase, withHostedLedger } from "./hosted-ledger";
import { deliverNotice, type NoticeJob, type WorkerNotice } from "./hq-notify";
import { slackConfig } from "./hq-slack";
import { dispatchCloud } from "./hq-cloud";
import { cloudConfig } from "./hq-cloud-config";
import { founderLabels } from "./hq-logistics";
import { gatewayAsk } from "./hq-research";
import { gatewayModel, gatewayToken, notesApi } from "./hq-slack-notes";
import { improve, readNight, type ImproveDeps } from "./hq-improve";
import { componentRegistry } from "./component-workspace-server";
import { atlas } from "./atlas";
import { origin as repository } from "@/scripts/engineering-control-plane/phase4/workspace-policy.mjs";
import { refreshPlan, refreshResult, threadNotice, threadShip, threadStarted, type PlansDeps, type ThreadDeps } from "./hq-slack-plans";
import { claimSteps, writeSteps } from "./hq-todo-how";
import { configuredFounderLabel } from "./hq-todos-view";
import { authenticateWorker, WorkerError, type WorkerDevice } from "./hq-worker";

export const workerReply = (value: unknown, status = 200) => NextResponse.json(value, { status, headers });

export function workerFailure(error: unknown) {
  if (error instanceof WorkerError) return workerReply({ error: error.code }, error.status);
  // Log the failure class only. Request bodies and credentials never reach the log.
  console.error("[hq-worker] unavailable", (error as { code?: unknown })?.code ?? (error instanceof Error ? error.name : "unknown"));
  return workerReply({ error: "workspace_unavailable" }, 503);
}

/** The worker API exists only on the hosted HQ. The reader deployment has no write login. */
export function workerDatabase(req: NextRequest) {
  const config = hostedHqConfig();
  return config && process.env.THREADFLO_HQ_CHATGPT_READER !== "1" && req.headers.get("host") === new URL(config.origin).host
    ? hostedDatabase() : null;
}

type Handler<D> = (db: Pool, device: D, body: Record<string, unknown>, req: NextRequest) => Promise<unknown>;

function route<D>(identify: (db: Pool, req: NextRequest) => Promise<D>, handler: Handler<D>, maximumBytes: number) {
  return async (req: NextRequest) => {
    try {
      const db = workerDatabase(req);
      if (!db) return workerReply({ error: "not_found" }, 404);
      const device = await identify(db, req);
      const body = await readEngineeringCommand(req, maximumBytes).catch(() => null);
      if (!body || typeof body !== "object" || Array.isArray(body)) throw new WorkerError("invalid_command", 400);
      return workerReply(await handler(db, device, body, req));
    } catch (error) { return workerFailure(error); }
  };
}

/** An enrolled Mac, authenticated on every call by its short-lived device token. */
export const workerRoute = (handler: Handler<WorkerDevice>, maximumBytes = 8192) =>
  route((db, req) => authenticateWorker(db, req.headers.get("authorization")), handler, maximumBytes);

/** Enrolment and token exchange carry their own proof in the body. */
export const pairingRoute = (handler: Handler<null>) => route(async () => null, handler, 1024);

/** A founder sees and controls only handoffs from sessions they created or joined, as elsewhere in HQ. */
export const readableHandoffs = async (founder: string, goals: string[]) => goals.length ? withHostedLedger(false, (_ledger, store) =>
  goals.filter(goal => store.knowledgeHandoff(goal) && store.canReadKnowledgeHandoff(goal, founder))) : [];

/** Of the founders with a subscribed browser: those who are still founders and may read this job. Judge jobs, checks and jobs from a Slack note are read by every founder. */
async function noticeReaders(founders: string[], job: NoticeJob) {
  const current = founders.filter(id => isOperator(id) && isOperator(id, process.env.THREADFLO_ENGINEERING_FOUNDER_IDS ?? ""));
  if (job.kind !== "handoff" || !current.length) return current;
  return withHostedLedger(false, (_ledger, store) => store.knowledgeHandoff(job.goal)
    ? current.filter(id => store.canReadKnowledgeHandoff(job.goal, id)) : []);
}

/** Everyone who may read HQ now: an operator who is also a founder. */
export const currentFounders = () => [...operatorIds()].filter(id => isOperator(id, process.env.THREADFLO_ENGINEERING_FOUNDER_IDS ?? ""));

const labelSetting = () => process.env.THREADFLO_HQ_FOUNDER_LABELS;
/** The HQ account THREADFLO_HQ_FOUNDER_LABELS gives a label, only if exactly one current founder has it. */
export function founderAccount(label: string): string | null {
  const own = currentFounders().filter(id => configuredFounderLabel(founderLabels(), id, labelSetting()) === label);
  return own.length === 1 ? own[0] : null;
}
export const founderOf = (account: string | null) => account ? configuredFounderLabel(founderLabels(), account, labelSetting()) : null;
function threads(): ThreadDeps | null {
  const config = slackConfig();
  return config && { config, send: notesApi(config), label: founderOf };
}
/** What a change asked on the job's page needs. Without Slack set up nothing is posted, and the follow-up is made all the same. */
export function changeDeps(db: Pool): PlansDeps {
  const known = threads(), components = componentRegistry();
  return { config: known?.config ?? { token: "", signingSecret: "", channel: "", team: "", origin: "" }, send: known?.send ?? (async () => null), label: founderOf, account: founderAccount,
    founders: new Map(), match: [], understand: null, items: components.components.map(item => ({ id: item.id, name: atlas[item.id]?.name ?? item.name })),
    pin: { repository, baseline: components.revision }, tell: notice => announce(db, notice), cloud: Boolean(cloudConfig()) };
}
const afterwards = (task: () => Promise<unknown>) => {
  const run = () => task().catch(error => console.error("[hq-slack-plans] not sent", (error as { code?: unknown })?.code ?? (error instanceof Error ? error.name : "unknown")));
  try { after(run); } catch { void run(); }
};
/** A founder approved, paused, resumed, cancelled or merged somewhere else: the plan and the result shown in a Slack thread are redrawn. */
export function redrawPlan(db: Pool, goal: unknown) {
  const deps = threads();
  if (deps && typeof goal === "string") afterwards(async () => { await refreshPlan(db, goal, deps); await refreshResult(db, goal, deps); });
}
/** A Mac answered about a job's open pull request: its Slack thread says so. "Still building" is not news. */
export function announceShip(db: Pool, input: Record<string, unknown>, output: unknown) {
  const deps = threads(), out = output as { ship?: unknown; live?: unknown } | null;
  if (deps && typeof input.goal === "string" && typeof out?.ship === "string" && out.live !== "waiting") afterwards(() => threadShip(db, input.goal as string, deps));
}
/** A Mac moved a job to running: its Slack thread, if it has one, says so. */
export function announceStart(db: Pool, input: Record<string, unknown>, output: unknown) {
  const deps = threads();
  if (deps && input.state === "running" && typeof input.goal === "string" && (output as { state?: unknown } | null)?.state === "running") afterwards(() => threadStarted(db, input.goal as string, deps));
}
/**
 * Starts the cloud jobs that are due (hq-cloud.ts), after the request that made one due has been answered. Cheap when
 * nothing is due, and safe to ask twice: each start is taken by one request only.
 */
export function kickCloud(db: Pool) {
  const config = cloudConfig(), deps = threads();
  if (config) afterwards(() => dispatchCloud(db, config, {
    started: start => start.stage === "build" && deps ? threadStarted(db, start.goal, deps) : undefined,
    failed: (start, reason) => { announce(db, { kind: "failed", goal: start.goal, key: String(start.fence), reason }); redrawPlan(db, start.goal); },
  }));
}

/**
 * HQ writes the steps of new to-dos by itself (hq-todo-how.ts). They are taken now, so the page can say they are being
 * written, and written after this request was answered. Without a model, or before migration 024, nothing happens.
 */
export async function stepsSoon(db: Pool, req: Pick<NextRequest, "headers">) {
  const token = gatewayToken(process.env, req.headers.get("x-vercel-oidc-token"));
  if (!token) return;
  try {
    const todos = await claimSteps(db);
    if (!todos.length) return;
    const write = () => writeSteps(db, todos, gatewayAsk({ token, model: gatewayModel(), timeoutMs: 30_000 }));
    try { after(write); } catch { void write(); }
  } catch (error) { console.error("[hq-todos] steps", (error as { code?: unknown })?.code ?? "unknown"); }
}

/** What HQ needs to improve itself (hq-improve.ts): the deployed commit, the map, one model and the founders to tell. */
export function improveDeps(db: Pool, req: NextRequest): ImproveDeps {
  const components = componentRegistry(), token = gatewayToken(process.env, req.headers.get("x-vercel-oidc-token"));
  return { pin: { repository, baseline: components.revision }, items: components.components.map(item => ({ id: item.id, name: atlas[item.id]?.name ?? item.name })),
    ask: token ? gatewayAsk({ token, model: gatewayModel() }) : null, tell: notice => announce(db, notice) };
}
let improvedAt = 0;
/**
 * Looks at most once a minute whether HQ's own daily work is due, and reads a finished look after this request was
 * answered. `mac` is the Mac that asks for work, or null for a founder's page. True: such a reading was started, so the
 * request should end soon. Whatever goes wrong here is logged by its class: no Mac and no page ever waits or fails for it.
 */
export async function improveSoon(db: Pool, req: NextRequest, mac: string | null): Promise<boolean> {
  if (Date.now() - improvedAt < 60_000) return false;
  improvedAt = Date.now();
  const failed = (error: unknown) => console.error("[hq-improve]", (error as { code?: unknown })?.code ?? (error instanceof Error ? error.name : "unknown"));
  try {
    const deps = improveDeps(db, req), reading = await improve(db, deps, mac);
    if (!reading) return false;
    const read = () => readNight(db, deps, reading).catch(failed);
    try { after(read); } catch { void read(); }
    return true;
  } catch (error) { failed(error); return false; }
}

/**
 * Tells founders about a queue event after the request that caused it has been answered: on their browsers and in the
 * founders' Slack channel when it is set up. The queue never waits for a push service or Slack and never fails because
 * of one: whatever goes wrong here is logged by its class and dropped.
 */
export function announce(db: Pool, notice: WorkerNotice | null) {
  if (!notice) return;
  const thread = threads();
  const slack = { config: slackConfig(), founders: currentFounders(), ...(thread && { thread: (one: WorkerNotice) => threadNotice(db, one, thread) }) };
  const task = () => deliverNotice(db, notice, { readers: noticeReaders, slack }).then(() => undefined, error =>
    console.error("[hq-notify] not sent", (error as { code?: unknown })?.code ?? (error instanceof Error ? error.name : "unknown")));
  try { after(task); } catch { void task(); }
}
