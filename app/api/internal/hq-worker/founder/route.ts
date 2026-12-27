import { NextRequest } from "next/server";
import { requireEngineeringFounder } from "@/lib/observability/engineering-access";
import { readEngineeringCommand, sameOriginEngineeringCommand } from "@/lib/observability/engineering-http";
import { withHostedLedger } from "@/lib/living-map/hosted-ledger";
import { createEnrolment, founderControl, queuedLoop, queueJob, revokeDevice, todayActivity, WorkerError, workerJobTitle, workerOverview } from "@/lib/living-map/hq-worker";
import { announce, changeDeps, kickCloud, redrawPlan, readableHandoffs as readable, stepsSoon, workerDatabase, workerFailure, workerReply } from "@/lib/living-map/hq-worker-http";
import { noticeFrom, NotifyError, pushStatus, removePushSubscription, savePushSubscription, testPush } from "@/lib/living-map/hq-notify";
import { assessGoals, proposeFromVerdict, queueAssessment } from "@/lib/living-map/hq-assess";
import { changeResult } from "@/lib/living-map/hq-slack-plans";
import { partGoals, queuePart } from "@/lib/living-map/hq-parts";
import { queueSteward, stewardGoals } from "@/lib/living-map/hq-steward";
import { cloudConfig } from "@/lib/living-map/hq-cloud-config";
import { componentRegistry } from "@/lib/living-map/component-workspace-server";
import { fileSlackMessage, SlackError, slackConfig, slackView } from "@/lib/living-map/hq-slack";
import { chatJobActions } from "@/lib/living-map/hq-chat-oauth";
import { deleteNote, editNote, gatewayModel, gatewayToken, isChatNote, NoteError, noteGoals, notesView, queueNewJob, queueNoteJob, retryJob, slackFounders } from "@/lib/living-map/hq-slack-notes";
import { founderLabels, indiaToday, logisticsView } from "@/lib/living-map/hq-logistics";
import { gmailConnection } from "@/lib/hq-mail/store";
import { settingsStatus } from "@/lib/living-map/hq-logistics-settings";
import { addTodo, deleteTodo, editTodo, todosView, todoStatus } from "@/lib/living-map/hq-todos";
import { workTodo } from "@/lib/living-map/hq-todo-how";
import { gatewayAsk } from "@/lib/living-map/hq-research";
import { founderLabelFor, TodoError } from "@/lib/living-map/hq-todos-view";
import { origin as repository } from "@/scripts/engineering-control-plane/phase4/workspace-policy.mjs";
import { pilotEnabled, whatsappAttention, whatsappConnections } from "@/lib/communication-pilot/service";
import { SqlPilotStore } from "@/lib/communication-pilot/store";

// The hosted HQ database is in the US; keep HQ functions next to it (the merchant app stays in sin1).
export const preferredRegion = "iad1";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// Room for one model call (40 s at most), when HQ writes a to-do's steps.
export const maxDuration = 60;

// Refusals of the session ledger that a founder can act on. Anything else stays "unavailable".
const ledgerErrors = ["decision_changed", "decision_conflict", "session_conflict", "invalid_transition", "scope_denied", "invalid_command"];

export async function GET(req: NextRequest) {
  const founder = await requireEngineeringFounder();
  const db = founder && workerDatabase(req);
  if (!db) return workerReply({ error: "not_found" }, 404);
  try {
    const goal = req.nextUrl.searchParams.get("goal");
    // Whether this founder can be notified, and on which of their browsers. It never fails the page.
    // Messages from the founders' Slack channel about this job, this item, or (on Today) the latest and the unfiled.
    // Display only. It never fails the page either.
    const component = req.nextUrl.searchParams.get("component");
    // Notes the founders sent to HQ from Slack or a chat: this item's, the draft this job came from, or (on Today and Work) the open ones.
    // Today (docs/architecture/hq-today.md), read with the rest so the count beside Today is right on every page: what
    // runs on the Macs, the founders' to-do lists, and the Logistics entries and settings that can need attention.
    // None of these fails the page: each says "not set up" or "unavailable" instead.
    const people = founderLabels();
    const viewer = { id: founder.id, label: founderLabelFor(people, { id: founder.id, email: founder.email }) };
    const today = indiaToday();
    const settings = settingsStatus(process.env, { oidc: Boolean(req.headers.get("x-vercel-oidc-token")) });
    const [overview, notifications, slack, notes, activity, todos, logistics, whatsapp, connections] = await Promise.all([workerOverview(db, goal, component),
      pushStatus(db, founder.id), slackView(db, { goal, component }),
      notesView(db, { goal, component }, { ready: Boolean(slackConfig()), founders: slackFounders(), people }),
      goal || component ? null : todayActivity(db).catch(() => null),
      goal || component ? null : stepsSoon(db, req).then(() => todosView(db, { people, viewer, today, jobTitle: workerJobTitle, suggests: Boolean(gatewayToken(process.env, req.headers.get("x-vercel-oidc-token"))) })),
      goal || component ? null : logisticsView(db, { people, settings, today }).then(({ state, today: day, accounts, settings: list }) =>
        ({ state, today: day, accounts, settings: list })),
      // WhatsApp on a founder's own number: only accounts that list this founder, and only who wrote when (no text).
      goal || component || !pilotEnabled() ? null : whatsappAttention(new SqlPilotStore(db), founder.id, new Date()).catch(() => null),
      goal || component ? null : (pilotEnabled() ? whatsappConnections(new SqlPilotStore(db), founder.id, new Date()).then(accounts => ({ state: "ready" as const, accounts }), () => ({ state: "unavailable" as const, accounts: [] }))
        : Promise.resolve({ state: "off" as const, accounts: [] })).then(async state => ({ whatsapp: state, gmail: await gmailConnection(db, founder.id), github: Boolean(process.env.THREADFLO_MAP_GITHUB_TOKEN?.trim()) }))]);
    // Judge jobs are about the map itself and steward jobs about the repository: every founder reads them.
    // Handoffs follow session membership.
    // Jobs queued from a note are about one map item, and every founder reads them too.
    const shared = (job: { kind: string }) => job.kind === "assess" || job.kind === "steward" || job.kind === "note" || job.kind === "part";
    const allowed = new Set([...overview.jobs.filter(shared).map(job => job.goal),
      ...await readable(founder.id, overview.jobs.filter(job => !shared(job)).map(job => job.goal))]);
    // A cloud job that is due was missed when its request ended early. Looking at HQ starts it.
    if (overview.jobs.some(job => job.cloud && !job.control && (job.state === "queued" || (job.parked && job.planSha256 && job.planSha256 === job.approvedPlanSha256)))) kickCloud(db);
    // Never fails the page.
    const chatActions = goal && allowed.has(goal) && /^[0-9a-f-]{36}$/.test(goal) ? await chatJobActions(db, goal).catch(() => []) : [];
    // Progress and token events only for jobs this founder can read, like the jobs themselves.
    const mine = activity && { progress: activity.progress.filter(row => allowed.has(row.goal)), builders: activity.builders.filter(row => allowed.has(row.goal)),
      exhausted: activity.exhausted.filter(row => allowed.has(row.goal)) };
    return workerReply({ devices: overview.devices, jobs: overview.jobs.filter(job => allowed.has(job.goal)),
      events: goal && allowed.has(goal) ? overview.events : [], cloud: Boolean(cloudConfig()), verdicts: overview.verdicts, notifications,
      slack: goal && !allowed.has(goal) ? { ...slack, messages: [] } : slack, notes,
      ...(chatActions.length && { chatActions }), ...(mine && { activity: mine }), ...(todos && { todos }), ...(logistics && { logistics }), ...(whatsapp && { whatsapp }), ...(connections && { connections }) });
  } catch (error) { return workerFailure(error); }
}

const noteFailure = (error: unknown) => error instanceof NoteError ? new WorkerError(error.code, ["invalid_command", "private_text", "item_required"].includes(error.code) ? 400
  : error.code === "unknown_note" ? 404 : 409) : error;

export async function POST(req: NextRequest) {
  const founder = await requireEngineeringFounder();
  const db = founder && workerDatabase(req);
  if (!db) return workerReply({ error: "not_found" }, 404);
  if (!sameOriginEngineeringCommand(req, founder.origin)) return workerReply({ error: "origin_denied" }, 403);
  try {
    const body = await readEngineeringCommand(req, 32 * 1024).catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new WorkerError("invalid_command", 400);
    if (body.action === "enrol_code") return workerReply(await createEnrolment(db, founder.id));
    if (body.action === "revoke_device") return workerReply({ ok: await revokeDevice(db, body.device).then(() => true) });
    // "Notify me on this device": a founder's own browser, switched on and off by them.
    if (["push_subscribe", "push_unsubscribe", "push_test"].includes(String(body.action))) {
      try {
        if (body.action === "push_subscribe") return workerReply({ notifications: await savePushSubscription(db, founder.id, body.subscription) });
        if (body.action === "push_unsubscribe") return workerReply({ notifications: await removePushSubscription(db, founder.id, body.endpoint) });
        return workerReply(await testPush(db, founder.id, body.endpoint));
      } catch (error) {
        throw error instanceof NotifyError ? new WorkerError(error.code, error.code === "invalid_subscription" ? 400 : 409) : error;
      }
    }
    // A founder files a Slack message by hand. This only changes where HQ shows it; nothing is sent to Slack.
    if (body.action === "slack_file") {
      const target = body.target === "unfile" || body.target === "dismiss" ? body.target : "attach";
      const component = typeof body.component === "string" && body.component ? body.component : null;
      const goal = typeof body.goal === "string" && body.goal ? body.goal.toLowerCase() : null;
      if (goal && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(goal)) throw new WorkerError("invalid_command", 400);
      if (component && !componentRegistry().components.some(item => item.id === component)) throw new WorkerError("invalid_command", 400);
      if (goal && !(await readable(founder.id, [goal])).length && !(await assessGoals(db, [goal])).length && !(await stewardGoals(db, [goal])).length && !(await partGoals(db, [goal])).length &&
          !(await noteGoals(db, [goal])).length) {
        throw new WorkerError("unknown_goal", 404);
      }
      try {
        return workerReply(await fileSlackMessage(db, founder.id, { ts: body.ts, component, goal, target }));
      } catch (error) {
        throw error instanceof SlackError ? new WorkerError(error.code, error.code === "invalid_command" ? 400 : error.code === "unknown_message" ? 404 : 409) : error;
      }
    }
    // A founder writes a job in HQ itself. It goes through the normal queue: planned first, and nothing is built before its plan is approved.
    if (body.action === "job_new") {
      try {
        const queued = await queueNewJob(db, founder.id, body, { repository, baseline: componentRegistry().revision, components: new Set(componentRegistry().components.map(item => item.id)) });
        kickCloud(db);
        return workerReply(queued);
      } catch (error) { throw noteFailure(error); }
    }
    // A founder edits, files, closes, deletes or queues a note sent from Slack or a chat. Nothing is sent to either. Queueing goes
    // through the normal queue as a prose goal for one item: the Mac plans it, and its approval and the Mac's go-ahead still apply.
    if (["note_edit", "note_delete", "note_queue"].includes(String(body.action))) {
      // Notes from chats need no Slack settings.
      if ((!slackConfig() || !slackFounders()) && !(await isChatNote(db, body.id))) throw new WorkerError("notes_unset");
      const components = new Set(componentRegistry().components.map(item => item.id));
      try {
        if (body.action === "note_edit") return workerReply(await editNote(db, founder.id, body, { components, founders: founderLabels() }));
        if (body.action === "note_delete") return workerReply(await deleteNote(db, founder.id, body.id));
        const queued = await queueNoteJob(db, founder.id, body, { repository, baseline: componentRegistry().revision, components });
        kickCloud(db);
        return workerReply(queued);
      } catch (error) { throw noteFailure(error); }
    }
    // Today's to-do lists: any founder adds, changes or deletes any to-do on either list. Every text is screened for
    // secrets. A change made on an older copy is refused, so one founder never silently overwrites the other.
    if (["todo_add", "todo_edit", "todo_delete", "todo_work"].includes(String(body.action))) {
      const people = founderLabels();
      const who = { id: founder.id, label: founderLabelFor(people, { id: founder.id, email: founder.email }) };
      try {
        if (body.action === "todo_add") { const added = await addTodo(db, who, body, people); await stepsSoon(db, req); return workerReply(added); }
        if (body.action === "todo_edit") return workerReply(await editTodo(db, who, body, people));
        // Its steps, its answer, or a question to the other founder. HQ's AI is asked here only when a founder presses for it.
        if (body.action === "todo_work") {
          const token = body.do === "suggest" ? gatewayToken(process.env, req.headers.get("x-vercel-oidc-token")) : null;
          return workerReply(await workTodo(db, who, body, people, token ? gatewayAsk({ token, model: gatewayModel() }) : null));
        }
        return workerReply(await deleteTodo(db, who, body));
      } catch (error) {
        throw error instanceof TodoError ? new WorkerError(error.code, todoStatus(error.code)) : error;
      }
    }
    // A judge job needs no session: it reads one item's manifesto at the deployed commit. It still needs both approvals.
    if (body.action === "queue_assessment") {
      return workerReply(await queueAssessment(db, founder.id, body.component, { repository, baseline: componentRegistry().revision }));
    }
    // A steward job needs no session either: one of four read-only checks at the deployed commit. Both approvals still apply.
    if (body.action === "queue_check") {
      return workerReply(await queueSteward(db, founder.id, body.agent, { repository, baseline: componentRegistry().revision }));
    }
    // The next part of a plan on main, built on a Mac. Both approvals still apply.
    if (body.action === "queue_part") {
      return workerReply(await queuePart(db, founder.id, body.plan, { repository, baseline: componentRegistry().revision }));
    }
    const goal = String(body.goal ?? "");
    if (body.action === "use_verdict") {
      // Recorded through the existing assessment proposal. A founder still approves it in the session.
      try {
        return workerReply(await proposeFromVerdict(db, founder.id, goal, componentRegistry(), run => withHostedLedger(true, run)));
      } catch (error) {
        const code = error instanceof Error && !(error instanceof WorkerError) ? error.message : "";
        throw ledgerErrors.includes(code) ? new WorkerError(code) : error;
      }
    }
    if (body.action === "queue") {
      // Queueing is the founder's explicit decision. Creating a handoff never queues it.
      const loop = queuedLoop(body.loop);
      const packet = await withHostedLedger(false, (_ledger, store) => {
        const knowledge = store.knowledgeHandoff(goal);
        if (!knowledge || !store.canReadKnowledgeHandoff(goal, founder.id)) throw new WorkerError("unknown_goal", 404);
        const phase = store.workspace(goal);
        if (!("stage" in phase) || phase.stage !== "handoff" || !store.knowledgeCurrent(knowledge)) throw new WorkerError("revalidation_required");
        return { goal, spec: store.get(goal).spec, knowledge, ...(loop && { loop }) };
      });
      await queueJob(db, founder.id, goal, packet);
      return workerReply({ state: "queued", control: null });
    }
    if (!(await readable(founder.id, [goal])).length && !(await assessGoals(db, [goal])).length && !(await stewardGoals(db, [goal])).length && !(await partGoals(db, [goal])).length &&
        !(await noteGoals(db, [goal])).length) {
      throw new WorkerError("unknown_goal", 404);
    }
    // A stopped job is started again as a new one, by any founder who can read it.
    if (body.action === "job_retry") {
      try {
        const queued = await retryJob(db, founder.id, body, { repository, baseline: componentRegistry().revision, components: new Set(componentRegistry().components.map(item => item.id)) });
        kickCloud(db);
        return workerReply(queued);
      } catch (error) { throw noteFailure(error); }
    }
    if (body.action === "change_pull_request") {
      const label = founderLabelFor(founderLabels(), { id: founder.id, email: founder.email });
      const next = await changeResult(db, founder.id, label ?? "a founder", goal, body.text, changeDeps(db));
      redrawPlan(db, goal);
      return workerReply(next);
    }
    const answer = await founderControl(db, founder.id, body);
    // An approved plan now waits on a Mac. The other founder is told; the one who approved it is not.
    announce(db, noticeFrom("founder", body, answer, founder.id));
    redrawPlan(db, body.goal);
    return workerReply(answer);
  } catch (error) { return workerFailure(error); }
}
