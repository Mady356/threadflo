"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { CircleCheck, CircleAlert, CircleHelp, Clock3, GitPullRequestDraft, Info, ListChecks, Monitor, Play, Plus, ScanSearch } from "lucide-react";
import { atlas } from "@/lib/living-map/atlas";
import {
  agentName, countdown, difficultyLabel, endsWith, errorText, exhaustedDetail, exhaustedLabel, exhaustionNote, flatten, formatCode, formatDuration, formatHours, formatTokens,
  awaitsMac, isApproved, isDigest, isJudgeJob, isLeased, isOnline, isStewardJob, jobKindLabel, jobPath, jobStatus, jobStep, jobUsage, judgeSteps, needsApproval, openStewardJob, plannedAround, plannedLine,
  readPlan, readUsage, openModelRecord, reasonText, relativeTime, sentTo, steps, stewardSteps, taskAgents, tierName, titleFor, usageLine, usageRowText, usageTotalsText, weekUsage, type JobUsage, type KnownPlan, type Pair,
  type WorkerDeviceView,
  type WorkerEventView, type WorkerJobView, type WorkerOverviewView,
} from "@/lib/living-map/hq-work";
import { canRequestPullRequest, deliveryReason, jobDelivery, type JobDelivery } from "@/lib/living-map/hq-delivery";
import { contextIgnored, contextRule, entryName, notesRule } from "@/lib/living-map/hq-job-context-view";
import { hqItself, onOwnList, ownPlan } from "@/lib/living-map/hq-improve-view";
import { canChange, canCheck, checkLines, commitUrl, jobShip, shipText, shortCommit, sizeOf, type JobShip } from "@/lib/living-map/hq-ship";
import { jobSize, sizeLine } from "@/lib/living-map/hq-job-size";
import { loopChecks, loopLimits, loopRoundsOf, readLoop } from "@/lib/living-map/hq-loop";
import { itemGoal } from "@/lib/living-map/directory-items";
import { manifestoFor, sourceUrl } from "@/lib/living-map/manifesto";
import { readAssessPlan, readVerdict, type AgentVerdict, type AssessPlan } from "@/lib/living-map/manifesto-verdict";
import { judgedBy, verdictView } from "@/lib/living-map/manifesto-view";
import { readStewardPlan, readStewardReport, stewardAgents, stewardChecks, stewardTallyText, stewardToneLabel, type StewardPlan, type StewardReport,
  type StewardTone } from "@/lib/living-map/steward-report";
import { cloudDevice, cloudName, cloudSteps, isCloudPlan, lastSession } from "@/lib/living-map/hq-cloud-view";
import { isPartJob, partConfirms, partJob, repoPlans } from "@/lib/living-map/hq-parts-view";
import { mapHref } from "@/lib/living-map/component-workspace";
import { UseVerdict, VerdictDetail } from "./manifesto-view";
import { SlackBlock } from "./hq-slack";
import { Glyph } from "./journey-icon";
import { workUrl } from "./journey-model";
import type { MapSnapshot } from "./map-model";
import base from "./overview.module.css";
import styles from "./hq-work.module.css";

const endpoint = "/api/internal/hq-worker/founder";
// The same address a notification opens.
export const jobUrl = jobPath;
export const macsUrl = workUrl + "&macs=1";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type Queue = { status: "loading" | "ready" | "unset" | "failed"; data: WorkerOverviewView | null; reload: () => void };

/**
 * One GET when the page opens, then one each time the workspace snapshot refreshes (`tick`), so the queue follows the
 * page's existing 60 s cadence and adds no loop of its own. 404 (not the hosted HQ) and 503 (no signing secret, no
 * worker tables, or the database is unreachable) both mean the Mac queue cannot be used here, which is shown calmly.
 */
export function useWorkerQueue(enabled: boolean, goal: string | null, tick: unknown, component: string | null = null): Queue {
  const [state, setState] = useState<Omit<Queue, "reload">>({ status: "loading", data: null });
  const [again, setAgain] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    // `component` asks for the full agent verdict of that one map item.
    fetch(endpoint + (goal ? "?goal=" + encodeURIComponent(goal) : component ? "?component=" + encodeURIComponent(component) : ""),
      { cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (controller.signal.aborted) return;
        if (response.status === 404 || response.status === 503) return setState({ status: "unset", data: null });
        if (!response.ok) throw new Error();
        const value = await response.json() as WorkerOverviewView;
        if (!Array.isArray(value?.jobs) || !Array.isArray(value.devices)) throw new Error();
        if (!controller.signal.aborted) setState({ status: "ready", data: { ...value, events: Array.isArray(value.events) ? value.events : [],
          verdicts: Array.isArray(value.verdicts) ? value.verdicts : [] } });
      }).catch(() => {
        // Keep what is on screen after a failed refresh. Only a first load shows the failure.
        if (!controller.signal.aborted) setState(previous => previous.data ? previous : { status: "failed", data: null });
      });
    return () => controller.abort();
  }, [enabled, goal, tick, again, component]);
  const reload = useCallback(() => setAgain(value => value + 1), []);
  return { ...state, reload };
}

export async function command(body: Record<string, unknown>): Promise<{ ok: true; value: Record<string, unknown> } | { ok: false; error: string }> {
  try {
    const response = await fetch(endpoint, { method: "POST", cache: "no-store", headers: { "content-type": "application/json" },
      body: JSON.stringify(body) });
    const value = await response.json().catch(() => ({}));
    if (response.ok) return { ok: true, value };
    return { ok: false, error: typeof value?.error === "string" ? value.error : response.status === 404 ? "not_found" : "failed" };
  } catch { return { ok: false, error: "failed" }; }
}

export const titleOf = (snapshot: MapSnapshot, job: Pick<WorkerJobView, "goal" | "plan" | "title">) => {
  const known = snapshot.work.goals.find(goal => goal.id === job.goal)?.objective;
  const plan = readPlan(job.plan);
  return titleFor(job, known ?? (plan?.kind === "plan" ? "Goal: " + plan.goal : null));
};
const day = (value: string | null) => value ? new Date(value).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : "";
const clock = (value: string | null, seconds = false) => value ? new Date(value).toLocaleTimeString("en-GB",
  { hour: "2-digit", minute: "2-digit", ...(seconds ? { second: "2-digit" } : {}) }) : "";
const deviceName = (devices: WorkerDeviceView[], id: string | null, fallback?: string | null) => id === cloudDevice ? cloudName :
  devices.find(device => device.id === id)?.name ?? fallback ?? "a Mac";

/** "You", the co-founder's name when HQ knows it, or "A founder". "HQ" when it approved one of its own small jobs. */
function founderLabel(snapshot: MapSnapshot, id: string | null) {
  if (id === hqItself) return "HQ";
  if (id && id === snapshot.author) return "You";
  const others = snapshot.today?.founders.filter(founder => !founder.self) ?? [];
  return others.length === 1 ? others[0].name : "A founder";
}

export function Tag({ tone, children }: { tone: string; children: ReactNode }) {
  return <em className={styles.tag} data-tone={tone}>{children}</em>;
}

const notSetUp = <div className={styles.calm} role="status">
  <strong>The Mac queue isn’t set up on this HQ yet.</strong>
  <p>It needs the worker tables and a signing secret on the hosted HQ. The rest of HQ works as usual.</p>
</div>;

// ---------------------------------------------------------------- Work list

/** "HQ jobs" at the top of Work: every job this founder can read, newest first. Hidden while it first loads. */
export function HqJobs({ snapshot, queue }: { snapshot: MapSnapshot; queue: Queue }) {
  const { data, status } = queue;
  if (status === "loading") return null;
  return <section className={base.section} aria-label="HQ jobs">
    <h2>HQ jobs{data && data.jobs.length > 0 && <small>{data.jobs.length === 1 ? "1 job" : data.jobs.length + " jobs"}</small>}</h2>
    {data && <ExhaustedNote queue={queue} />}
    {status === "unset" ? notSetUp : status === "failed" || !data ? <div role="status" className={styles.calm}>
      <p>Couldn’t load HQ jobs.</p>
      <button type="button" className={styles.btn} onClick={queue.reload}>Retry</button>
    </div> : !data.jobs.length ? <p>No HQ jobs yet. A handoff runs on a Mac only after a founder queues it.</p>
      : data.jobs.map(job => {
        const tag = jobStatus(job, data.devices);
        // A finished job says what it took: total time and the tokens its agents reported.
        const usage = jobUsage(job);
        const meta = [jobKindLabel(job), job.proposedByName && "plan from " + job.proposedByName, "queued " + day(job.queuedAt) + " " + clock(job.queuedAt),
          job.control === "pause" && "pause requested", job.control === "cancel" && "cancel requested",
          usage && usageLine(usage), "updated " + relativeTime(job.updatedAt)];
        return <Link key={job.goal} className={base.row} href={jobUrl(job.goal)} prefetch={false} data-job={job.state}>
          <Glyph name="repeat-2" />
          <span><strong>{titleOf(snapshot, job)}</strong><small>{meta.filter(Boolean).join(" · ")}</small></span>
          <Tag tone={tag.tone}>{tag.label}</Tag>
          <Glyph name="chevron-right" />
        </Link>;
      })}
  </section>;
}

/**
 * "Read-only checks" on Work: four buttons, one for each steward check. Pressing one queues a job. Nothing runs until a
 * Mac proposes the plan, a founder approves it here and that Mac gives its go-ahead (a person's click, or by itself for a small job). One open job for each check.
 */
export function StewardChecks({ queue }: { queue: Queue }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "ok" | "warn"; text: string; href?: string } | null>(null);
  if (queue.status !== "ready" || !queue.data) return null;
  const jobs = queue.data.jobs;
  async function ask(agent: string) {
    setBusy(agent); setMessage(null);
    const result = await command({ action: "queue_check", agent });
    setBusy(null);
    setMessage(result.ok ? { tone: "ok", text: "Queued. A Mac proposes the plan next; nothing runs until you approve it. Then a person confirms it on the Mac, unless that Mac runs small jobs without asking.",
      href: typeof result.value.goal === "string" ? jobUrl(result.value.goal) : undefined } : { tone: "warn", text: errorText(result.error) });
    queue.reload();
  }
  return <section className={base.section} aria-label="Read-only checks" data-steward-checks>
    <h2>Read-only checks<small>Run on a Mac · no agent · nothing is changed</small></h2>
    {stewardAgents.map(agent => {
      const check = stewardChecks[agent];
      const open = openStewardJob(jobs, agent);
      return <div key={agent} className={styles.device} data-check={agent}>
        <ScanSearch size={16} aria-hidden="true" />
        <span><strong>{check.title}</strong><small>{check.reads}{check.github ? " Needs the GitHub command line tool (gh), signed in, on the Mac." : ""}</small></span>
        {open ? <Link className={styles.btn} href={jobUrl(open.goal)} prefetch={false}>Open job</Link>
          : <button type="button" className={styles.btn} disabled={busy !== null} onClick={() => ask(agent)}>{busy === agent ? "Queueing…" : check.button}</button>}
      </div>;
    })}
    {message && <p className={styles.notice} data-tone={message.tone} role="status">{message.text}
      {message.href && <> <Link href={message.href} prefetch={false}>Open the job ›</Link></>}</p>}
  </section>;
}

/**
 * "Plans" on Work: build the next part of a plan that is on main. One press queues it, the approval starts it, and it
 * comes back as one draft pull request.
 */
export function RepoPlans({ queue }: { queue: Queue }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "ok" | "warn"; text: string; href?: string } | null>(null);
  if (queue.status !== "ready" || !queue.data) return null;
  const jobs = queue.data.jobs;
  async function build(plan: string) {
    setBusy(plan); setMessage(null);
    const result = await command({ action: "queue_part", plan });
    setBusy(null);
    setMessage(result.ok ? { tone: "ok", text: "Queued. A Mac proposes the steps next. Nothing is built until you approve them.",
      href: typeof result.value.goal === "string" ? jobUrl(result.value.goal) : undefined } : { tone: "warn", text: errorText(result.error) });
    queue.reload();
  }
  return <section className={base.section} aria-label="Plans" data-repo-plans>
    <h2>Plans<small>Built part by part on a Mac · one draft pull request each</small></h2>
    {repoPlans.map(plan => {
      const { open, last } = partJob(jobs, plan), delivery = last && !open ? jobDelivery(last) : null;
      return <div key={plan.id} className={styles.device} data-plan={plan.id}>
        <ListChecks size={16} aria-hidden="true" />
        <span><strong>{plan.name}</strong><small>{plan.about}{delivery?.url && <> Last part: <a href={delivery.url} target="_blank" rel="noreferrer">pull request #{delivery.number} ↗</a>. Merge it before the next one.</>}</small></span>
        {open ? <Link className={styles.btn} href={jobUrl(open.goal)} prefetch={false}>Open job</Link>
          : <button type="button" className={styles.btn} disabled={busy !== null} onClick={() => void build(plan.id)}>{busy === plan.id ? "Queueing…" : "Build the next part"}</button>}
      </div>;
    })}
    {message && <p className={styles.notice} data-tone={message.tone} role="status">{message.text}
      {message.href && <> <Link href={message.href} prefetch={false}>Open the job ›</Link></>}</p>}
  </section>;
}

/** Today and Work: a job failed in the last day because a Mac's subscriptions ran out of tokens. */
export function ExhaustedNote({ queue }: { queue: Queue }) {
  const note = queue.status === "ready" && queue.data ? exhaustionNote(queue.data.jobs) : null;
  return note ? <p className={styles.notice} data-tone="warn" data-exhausted role="status">{note}</p> : null;
}

/**
 * "This week" in the Work rail: finished jobs of the last seven days, their hours and tokens by agent. Worked out here
 * from the jobs already loaded. Hidden until a job has reported usage.
 */
export function WeekCard({ queue }: { queue: Queue }) {
  const week = queue.status === "ready" && queue.data ? weekUsage(queue.data.jobs) : null;
  if (!week) return null;
  return <section className={base.card} aria-label="This week" data-week>
    <h2>This week</h2>
    <dl className={base.pairs}>
      <div><dt>Jobs finished</dt><dd>{week.jobs}</dd></div>
      <div><dt>Agent time</dt><dd>{formatHours(week.seconds)}</dd></div>
      <div><dt>Tokens reported</dt><dd>{formatTokens(week.tokens)}</dd></div>
      {week.agents.map(agent => <div key={agent.provider} data-agent={agent.provider}>
        <dt>{agent.name} · {tierName(agent.tier).toLowerCase()}</dt>
        <dd>{formatDuration(agent.seconds)} · {agent.tokens === null ? "tokens not reported" : formatTokens(agent.tokens)}</dd></div>)}
    </dl>
    <small>Last 7 days. Time is what the agents’ processes ran. Tokens are what each CLI reported; nothing is estimated.</small>
  </section>;
}

/** How the open model does on the small tasks it gets. Absent until a job used one. */
export function OpenModelCard({ queue }: { queue: Queue }) {
  const record = queue.status === "ready" && queue.data ? openModelRecord(queue.data.jobs) : null;
  if (!record) return null;
  return <section className={base.card} aria-label="Open model" data-open-model>
    <h2>Open model</h2>
    <dl className={base.pairs}>
      <div><dt>Tasks it finished itself</dt><dd>{record.own}</dd></div>
      <div><dt>Tasks another agent took over</dt><dd>{record.taken}</dd></div>
      {record.stopped > 0 && <div><dt>Jobs that stopped</dt><dd>{record.stopped}</dd></div>}
    </dl>
    <small>From the jobs HQ still lists. Another agent reviews every task.</small>
  </section>;
}

/** The Macs card in the Work rail. */
export function MacsCard({ queue }: { queue: Queue }) {
  if (queue.status !== "ready" || !queue.data) return null;
  const { devices, jobs } = queue.data;
  const enrolled = devices.filter(device => !device.revokedAt);
  return <section className={base.card} aria-label="Macs">
    <h2>Macs</h2>
    {!enrolled.length ? <p>No Mac is enrolled yet.</p> : <dl className={base.pairs}>{enrolled.map(device => {
      const running = jobs.filter(job => job.worker === device.id && job.state === "running").length;
      return <div key={device.id}><dt>{device.name}</dt>
        <dd className={styles.plain}>{running ? <Tag tone="accent">Running {running}</Tag>
          : isOnline(device) ? <Tag tone="ok">Online</Tag> : <Tag tone="neutral">Seen {relativeTime(device.lastSeenAt)}</Tag>}</dd></div>;
    })}</dl>}
    <div className={base.links}><Link href={macsUrl} prefetch={false}>Manage Macs ›</Link></div>
  </section>;
}

export function HowWorkMoves() {
  return <section className={base.card} aria-label="How work moves">
    <h2>How work moves</h2>
    <ol className={styles.howto}>
      <li>1 · Write a prompt against a map goal</li>
      <li>2 · Review the plan and its limits</li>
      <li>3 · Approve it here, then confirm it on the Mac</li>
      <li>4 · Agents build and review separately</li>
      <li>5 · Review the draft pull request or the report, and decide</li>
    </ol>
    <small>Nothing starts without a founder’s approval, except small improvements of HQ’s own while a founder allows them.</small>
  </section>;
}

// ---------------------------------------------------------------- Shared pieces

function Confirm({ title, body, action, close, run }: { title: string; body: string; action: string; close: () => void; run: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);
  return <dialog ref={ref} className={styles.dialog} aria-label={title} onCancel={event => { event.preventDefault(); close(); }}>
    <h2>{title}</h2>
    <p>{body}</p>
    <div className={styles.actions}>
      <button type="button" className={styles.btn} onClick={close} autoFocus>Keep it</button>
      <button type="button" className={styles.btn} data-danger onClick={() => { close(); run(); }}>{action}</button>
    </div>
  </dialog>;
}

function Crumbs({ current }: { current: string }) {
  return <nav className={styles.crumbs} aria-label="Work path">
    <Link href={workUrl} prefetch={false}>Work</Link><Glyph name="chevron-right" /><strong aria-current="page">{current}</strong>
  </nav>;
}

function Steps({ job }: { job: WorkerJobView }) {
  const at = jobStep(job);
  const halted = ["failed", "stalled"].includes(job.state) ? "stopped" : ["cancelled", "paused"].includes(job.state) ? "held" : "current";
  return <ol className={styles.steps} aria-label="Progress">
    {(isJudgeJob(job) ? judgeSteps : isStewardJob(job) ? stewardSteps : job.cloud ? cloudSteps : steps).map((name, index) => <li key={name}
      data-step={index < at ? "done" : index === at ? halted : "next"}
      aria-current={index === at ? "step" : undefined}>
      {index > 0 && <Glyph name="chevron-right" />}<span>{name}</span>
    </li>)}
  </ol>;
}

function Pairs({ pairs, label }: { pairs: Pair[]; label: string }) {
  return <dl className={styles.kv} aria-label={label}>{pairs.map((pair, index) =>
    <div key={index}><dt>{pair.key}</dt><dd>{pair.value}</dd></div>)}</dl>;
}

function Fingerprint({ job, approved }: { job: WorkerJobView; approved: boolean }) {
  if (!isDigest(job.planSha256)) return null;
  return <section className={styles.block} aria-label="Plan fingerprint">
    <h2>Plan fingerprint</h2>
    <div className={styles.print}>
      <span>{approved ? "Approved in HQ" : "SHA-256 of the goal and this plan"}
        {approved && <Tag tone="ok">Matches the plan</Tag>}</span>
      <code data-fingerprint>{job.planSha256}</code>
    </div>
    {!approved && !job.cloud && <p>The Mac shows the same fingerprint when it asks you to confirm. If it differs, the Mac refuses to run.</p>}
  </section>;
}

function GoalCard({ plan, prompt, mac }: { plan: KnownPlan; prompt: string | null; mac: string }) {
  const components = [...new Set(plan.tasks.map(task => task.component).filter(Boolean))];
  const { planned } = plan, cloud = isCloudPlan(plan);
  return <>
    <div className={styles.goal}>
      <div><span>{components.map(id => atlas[id]?.name ?? id).join(" · ") || "Goal"}</span></div>
      <strong>{plan.goal || "No goal line in this plan."}</strong>
    </div>
    {planned ? <>
      {/* The Mac turned a prose goal into this objective. Both are shown: approve only if the objective does what the goal asks. */}
      <p className={styles.note} data-planned>{cloud ? "Claude planned it in the cloud, from this goal" : plannedLine(mac, planned.planner)}{!cloud && planned.planningStarts ? " · " + planned.planningStarts + " read-only planning start" + (planned.planningStarts === "1" ? "" : "s") : ""}</p>
      <div className={styles.prompt}><small>The prose goal</small><p>{planned.prose || "No prose goal in this plan."}</p></div>
      {!cloud && <div className={styles.prompt}><small>The objective the Mac will run</small><pre>{plan.objective}</pre></div>}
    </> : <>
      {prompt && <div className={styles.prompt}><small>Your prompt</small><p>{prompt}</p></div>}
      {plan.objective && <details className={styles.more}><summary>Full objective the Mac will run</summary><pre>{plan.objective}</pre></details>}
    </>}
  </>;
}

/** What the planner was given besides the founder's words. It is in the plan, so the fingerprint covers every line shown here. */
function Told({ plan, job }: { plan: KnownPlan; job: WorkerJobView }) {
  const { context, notes, picture } = plan;
  if (!context && !notes && !picture && !(job.context && plan.planned)) return null;
  return <section className={styles.block} aria-label={notes ? "What the agents were told" : "What the planner was told"} data-told={context ? context.items.length : 0}>
    <h2>{notes ? "What the agents were told" : "What the planner was told"}</h2>
    {picture && <div className={styles.prompt} data-picture><small>What it understood from the picture in Slack</small><p>{picture.saw}</p>
      <small>If that is wrong, do not approve. Say in Slack what the picture shows.</small></div>}
    {context ? <>
      {context.items.map((item, index) => <div key={index} className={styles.prompt} data-kind={item.kind}><small>{entryName(item)}{item.date && " · " + item.date} · {item.by}</small><p>{item.text}</p>{notes?.details?.[index] && <p>{notes.details[index]}</p>}</div>)}
      <p className={styles.note}>{notes ? notesRule : contextRule}</p>
    </> : job.context && plan.planned ? <p className={styles.note}>{job.context === "left_out" ? "A founder left out what HQ knows about this item." : contextIgnored}</p> : null}
    {notes && <details className={styles.more}><summary>{notes.pulls ? notes.pulls.length + (notes.pulls.length === 1 ? " open pull request" : " open pull requests") : "Open pull requests could not be read"}</summary>
      {notes.pulls?.map(pull => <div key={pull.number} className={styles.prompt}><small>#{pull.number}{pull.state === "draft" && " · draft"}</small><p>{pull.title}</p>{pull.about && <p>{pull.about}</p>}</div>)}
      <p className={styles.note}>{notes.cannotSend}</p></details>}
  </section>;
}

function Tasks({ plan }: { plan: KnownPlan }) {
  const { limits } = plan;
  const summary = [plan.tasks.length === 1 ? "1 task" : plan.tasks.length + " tasks",
    limits.starts && (plan.loop ? "up to " + limits.maxStarts : limits.starts) + " agent starts",
    plan.loop ? "up to " + plan.loop.rounds + " rounds" : limits.minutes && limits.minutes + " min"].filter(Boolean).join(" · ");
  return <section className={styles.block} aria-label="Tasks">
    <h2>Tasks<small>{summary}</small></h2>
    {plan.tasks.map((task, index) => <div key={index} className={styles.task}>
      <Glyph name="list-checks" />
      <div>
        <strong>{index + 1} · {atlas[task.component]?.name ?? task.component}</strong>
        <small>{task.files.join(" · ") || "No files named"}</small>
        <small>Checks: {task.checks || "none named"}{task.order === "ordered" ? " · runs in order" : ""}</small>
        {difficultyLabel(task.difficulty) && <small data-difficulty={task.difficulty}>Difficulty: {difficultyLabel(task.difficulty)}</small>}
        <small data-builder={task.builder}>{taskAgents(task, plan)}</small>
        {task.instructions && <details className={styles.more} open={plan.format === "threadflo-hq-mac/part/1"}><summary>Instructions</summary><pre>{task.instructions}</pre></details>}
      </div>
    </div>)}
    {sentTo(plan) && <p className={styles.note} data-sent-to>{sentTo(plan)}</p>}
    {plan.unavailable.length > 0 && <p className={styles.note} data-unavailable>{plannedAround(plan.unavailable)}</p>}
    {plan.boundary && <p className={styles.note}>{plan.boundary}</p>}
  </section>;
}

/** "Keep going until it works": the approved limits, what decides that it works, and how each round went. */
function LoopBlock({ job, plan, events }: { job: WorkerJobView; plan: KnownPlan | null; events: WorkerEventView[] }) {
  const loop = plan?.loop, asked = readLoop(job.loop);
  if (!loop && !asked) return null;
  // The plan is what runs. A Mac whose app is older than loops proposes a plan that runs once.
  if (plan && !loop) return <p className={styles.notice} data-tone="warn" data-loop="missing" role="note">You asked HQ to keep going until this works, but this plan runs once: the app on the Mac
    does not know loops yet. Cancel it, run install.sh on that Mac and queue the job again, or approve one run.</p>;
  const shown = loop ?? asked!, rounds = loopRoundsOf(events);
  return <section className={styles.block} aria-label="Rounds" data-loop="on">
    <h2>Keeps going until it works<small>{loopLimits(shown)}{plan ? " · at most " + plan.limits.maxStarts + " agent starts in all" : ""}</small></h2>
    <p className={styles.note}>{loopChecks(shown)} One approval covers every round. Each stays inside the same tasks and files, and no round merges anything.</p>
    {rounds.map((round, index) => <div key={index} className={styles.approval}>
      {round.ok ? <CircleCheck size={16} aria-hidden="true" data-done /> : <Info size={16} aria-hidden="true" />}
      <span><strong>{round.title}</strong><small>{round.text}</small></span><small>{clock(round.at)}</small></div>)}
  </section>;
}

/** What happens to a finished result, as the approved plan says it. */
function PlanEnd({ plan, own }: { plan: KnownPlan; own: "merge" | "build" | null }) {
  const end = endsWith(plan, own);
  if (!end) return null;
  return <section className={styles.block} aria-label="When it finishes" data-plan-end={plan.delivery?.opens ? "pull-request" : "keep"}>
    <h2>When it finishes</h2>
    <div className={styles.approval}><GitPullRequestDraft size={16} aria-hidden="true" />
      <span><strong>{end.title}</strong><small>{end.detail}</small></span></div>
  </section>;
}

/** From an open pull request to main: what was checked, Merge for exactly that, or a change. The Mac does the work. */
function ShipBlock({ ship, checks, change, busy, act, mac, who }: { ship: JobShip | null; checks: boolean; change: boolean; busy: boolean; mac: string; who: string | null;
  act: (action: string, extra?: Record<string, unknown>) => Promise<void> }) {
  const [asking, setAsking] = useState(false), [merging, setMerging] = useState(false), [text, setText] = useState("");
  const status = ship ? shipText(ship, who, mac) : null, lines = ship?.checks ? checkLines(ship.checks) : null;
  if (!status && !checks && !change) return null;
  return <div data-ship={ship?.state ?? "none"}>
    {status && <p className={styles.notice} data-tone={status.tone === "warn" ? "warn" : undefined} role="status"><strong>{status.label}.</strong> {status.text}
      {ship?.merge && <> <a href={commitUrl(ship.merge)} target="_blank" rel="noreferrer">Merge {shortCommit(ship.merge)} ↗</a></>}</p>}
    {!ship && checks && <p className={styles.note}>The Mac can check it against main and then offer Merge here. If nothing happens, the app on {mac} is too old: run install.sh there.</p>}
    {ship?.checks && lines && <>
      <p className={styles.note}>{sizeOf(ship.checks)}</p>
      {lines.passed.map(line => <div key={line} className={styles.approval}><CircleCheck size={16} aria-hidden="true" data-done /><span><strong>Checked</strong><small>{line}</small></span></div>)}
      {lines.not.map(line => <div key={line} className={styles.approval}><Info size={16} aria-hidden="true" /><span><strong>Not checked</strong><small>{line}</small></span></div>)}</>}
    <div className={styles.actions}>
      {ship?.state === "ready" && <button type="button" className={styles.btn} data-primary disabled={busy} onClick={() => setMerging(true)}>Merge</button>}
      {checks && ship?.state !== "replaced" && ship?.state !== "ready" && <button type="button" className={styles.btn} disabled={busy} onClick={() => act("check_pull_request")}>{ship ? "Check again" : "Check for merging"}</button>}
      {change && !asking && <button type="button" className={styles.btn} disabled={busy} onClick={() => setAsking(true)}>Change this</button>}</div>
    {change && asking && <form onSubmit={event => { event.preventDefault(); void act("change_pull_request", { text }); }}>
      <label><small>What to change</small><textarea className={styles.field} rows={3} maxLength={500} required value={text} onChange={event => setText(event.target.value)} /></label>
      <p className={styles.note}>HQ makes a new job with the same task, what this version did, and your words. It needs a new approval. This draft can’t be merged any more, and is closed when the new one has its own.</p>
      <div className={styles.actions}><button type="submit" className={styles.btn} data-primary disabled={busy || !text.trim()}>Make a new version</button>
        <button type="button" className={styles.btn} disabled={busy} onClick={() => setAsking(false)}>Keep this one</button></div></form>}
    {merging && ship?.checks && <Confirm close={() => setMerging(false)} run={() => { void act("merge_pull_request", { number: ship.number, head: ship.head, main: ship.checks!.main }); }}
      title={"Merge pull request " + ship.number + "?"} body={mac + " checks it once more and merges it into main. HQ is rebuilt with it. The merchant app is not released."} action="Merge" />}
  </div>;
}

/** The pull request of a finished build job: the link, where it stands, or why there is none. */
function PullRequest({ delivery, ship, own, mac, online, can, busy, open, children }: { delivery: JobDelivery | null; ship: JobShip | null; /** HQ may still merge it by itself. */ own: boolean; mac: string; online: boolean; can: boolean; busy: boolean; open: () => void; children: ReactNode }) {
  if (!delivery && !can) return null;
  const cloud = mac === cloudName;
  const state = delivery?.state;
  const [title, detail] = state === "opened" ? [null, ship?.state === "merged" || ship?.state === "closed" ? "From " + (delivery?.branch ?? "this job’s branch") + "." : "Opened as a draft" + (delivery?.branch ? " from " + delivery.branch : "") + ". " + (cloud ? "Nothing is merged, and no second agent reviewed it. Read it on GitHub, press Ready for review there and then Merge." : own ? "HQ merges it by itself if every check passes and it stays small." : "Nothing is merged unless a founder presses Merge or merges it on GitHub.")]
    : state === "opening" ? ["Opening the draft pull request", mac + " checks the patches again and pushes them. This takes about a minute."]
    : state === "planned" || state === "requested" ? ["Waiting for " + mac, online ? "It opens the draft pull request next. If nothing happens, check that it accepts HQ jobs and has the latest app."
      : "It has the patches and is asleep or offline. It opens the draft pull request when it is back and accepts HQ jobs."]
    : state === "kept" ? ["Not opened", "No pull request was opened because " + deliveryReason(delivery?.reason) + "." + (delivery?.detail ? " (" + delivery.detail + ")" : "") + " The patches are on " + mac + "."]
    : ["No pull request yet", "The patches are on " + mac + ". It can check them again and open a draft pull request against main. That merges nothing."];
  return <section className={styles.block} aria-label="Pull request" data-delivery={state ?? "none"}>
    <h2>Pull request{state && <Tag tone={state === "opened" ? "ok" : state === "kept" ? "warn" : "accent"}>{state === "opened" ? ship?.state === "merged" ? "Merged" : ship?.state === "closed" ? "Closed" : "Draft" : state === "kept" ? "Not opened" : "In progress"}</Tag>}</h2>
    <div className={styles.approval}><GitPullRequestDraft size={16} aria-hidden="true" />
      <span><strong>{delivery?.url ? <a href={delivery.url} target="_blank" rel="noreferrer">Pull request #{delivery.number} ↗</a> : title}</strong><small>{detail}</small></span></div>
    {can && <div className={styles.actions}><button type="button" className={styles.btn} data-primary disabled={busy} onClick={open}>
      <GitPullRequestDraft size={16} aria-hidden="true" />{state === "kept" ? "Try again" : "Open draft pull request"}</button></div>}
    {children}
  </section>;
}

function PlanSection({ plan }: { plan: ReturnType<typeof readPlan> }) {
  if (!plan) return null;
  if (plan.kind === "plan") return <Tasks plan={plan} />;
  return <section className={styles.block} aria-label="Plan">
    <h2>Plan<small>Shown as fields: this plan is not in a shape HQ knows</small></h2>
    <Pairs pairs={plan.pairs} label="Plan fields" />
  </section>;
}

/** The plan of a judge job: which item, which manifesto revision, which commit and which two agents. It builds nothing. */
function JudgePlan({ plan }: { plan: AssessPlan }) {
  const name = atlas[plan.component]?.name ?? plan.component;
  return <section className={styles.block} aria-label="Plan" data-judge-plan>
    <h2>Plan<small>Read only · no agent planned this</small></h2>
    <dl className={styles.kv}>
      <div><dt>Map item</dt><dd><Link href={mapHref(plan.component) + "&explore=1"} prefetch={false}>{name}</Link></dd></div>
      <div><dt>Manifesto</dt><dd><a href={sourceUrl(plan.base, plan.manifestoPath)} target="_blank" rel="noreferrer">{plan.manifestoPath} ↗</a>
        {" "}· revision <code>{plan.manifestoRevision.slice(0, 12)}</code></dd></div>
      <div><dt>Commit</dt><dd><code>{plan.base}</code></dd></div>
      <div><dt>Judges</dt><dd>{judgedBy([plan.judge, plan.second])}, each on its own. Two different agents, never a local model.</dd></div>
      <div><dt>Limits</dt><dd>{plan.limits.starts} read-only starts · {plan.limits.minutes} minutes each · no corrections</dd></div>
    </dl>
    {plan.unavailable.length > 0 && <p className={styles.note} data-unavailable>Planned around {plan.unavailable.map(agentName).join(" and ")}: out of tokens on the Mac.</p>}
    {plan.boundary && <p className={styles.note}>{plan.boundary}</p>}
  </section>;
}

/** The verdict of a finished judge job. A suggestion: it becomes a rating only when a founder approves the proposal. */
function JudgeResult({ goal, verdict, snapshot }: { goal: string; verdict: AgentVerdict; snapshot: MapSnapshot }) {
  const manifesto = manifestoFor(verdict.component);
  const view = verdictView(verdict, manifesto?.revision);
  const item = snapshot.registry.components.find(component => component.id === verdict.component);
  return <section className={styles.block} aria-label="Verdict" data-verdict={view.stale ? "stale" : verdict.overall}>
    <h2>Agent verdict<span><Tag tone={view.tone}>{view.label}</Tag>{view.stale && <> <Tag tone="warn">Stale</Tag></>}</span></h2>
    <p className={styles.note}>{view.count} · {view.judged} · by {view.by}</p>
    <p className={styles.note}>{view.stale ? view.staleText : view.suggestion + ". This is the agents’ suggestion, not a rating: only a founder approves a rating."}</p>
    <VerdictDetail verdict={verdict} manifesto={manifesto} />
    <UseVerdict goal={goal} component={verdict.component} verdict={verdict} rateable={Boolean(item && itemGoal(item))} />
    <p className={styles.note}>The agents only read. Nothing was changed, and no file text was sent to HQ.</p>
  </section>;
}

/** The plan of a steward job: which check, what it reads and at which commit. No agent starts and nothing is built. */
function StewardPlanSection({ plan }: { plan: StewardPlan }) {
  return <section className={styles.block} aria-label="Plan" data-steward-plan>
    <h2>Plan<small>Read only · no agent planned this</small></h2>
    <dl className={styles.kv}>
      <div><dt>Check</dt><dd>{stewardChecks[plan.agent].title}</dd></div>
      <div><dt>What it reads</dt><dd>{plan.reads}</dd></div>
      <div><dt>Where from</dt><dd>{plan.source === "github" ? "GitHub, through the gh command already signed in on the Mac, with read requests only. HQ and the app never see a token."
        : "A throwaway copy of the commit on the Mac. GitHub is not read."}</dd></div>
      {plan.compares !== null && <div><dt>Compared with</dt><dd>{plan.compares === "0" ? "No earlier run recorded here: this will be the first."
        : plan.compares + (plan.compares === "1" ? " score" : " scores") + " from the last run recorded here"}</dd></div>}
      <div><dt>Commit</dt><dd><code>{plan.base}</code></dd></div>
      <div><dt>Limits</dt><dd>No agent starts · {plan.limits.minutes} minutes</dd></div>
    </dl>
    {plan.boundary && <p className={styles.note}>{plan.boundary}</p>}
  </section>;
}

const toneIcon: Record<StewardTone, ReactNode> = { attention: <CircleAlert size={16} aria-hidden="true" />, unverified: <CircleHelp size={16} aria-hidden="true" />,
  info: <Info size={16} aria-hidden="true" />, ok: <CircleCheck size={16} aria-hidden="true" data-done /> };
const toneTag: Record<StewardTone, string> = { attention: "warn", unverified: "accent", info: "neutral", ok: "ok" };
/** The report of a finished steward job. A suggestion only: nothing here approves, rates, closes or releases anything. */
function StewardResult({ report }: { report: StewardReport }) {
  const [all, setAll] = useState(false);
  const rows = all ? report.rows : report.rows.slice(0, 12);
  return <section className={styles.block} aria-label="Report" data-steward-report={report.agent}>
    <h2>Report<Tag tone={report.tally.attention ? "warn" : report.tally.unverified ? "accent" : "ok"}>{stewardTallyText(report)}</Tag></h2>
    {report.headline && <p className={styles.note}>{report.headline}</p>}
    <p className={styles.note}>{report.ranAt ? "Read on " + day(report.ranAt) + " at " + clock(report.ranAt) + " · " : ""}commit <code>{report.base.slice(0, 12)}</code></p>
    {!report.rows.length && <p>The check found nothing to list.</p>}
    {rows.map((row, index) => <div key={index} className={styles.approval} data-tone={row.tone}>
      {toneIcon[row.tone]}
      <span><strong>{row.href ? <a href={row.href} target="_blank" rel="noreferrer">{row.title} ↗</a> : row.title}</strong>{row.detail && <small>{row.detail}</small>}</span>
      <Tag tone={toneTag[row.tone]}>{stewardToneLabel[row.tone]}</Tag>
    </div>)}
    {report.rows.length > 12 && <button type="button" className={styles.btn} aria-expanded={all} onClick={() => setAll(value => !value)}>
      {all ? "Show fewer" : "Show all " + report.rows.length}</button>}
    {report.omitted > 0 && <p className={styles.note}>{report.omitted} more {report.omitted === 1 ? "row was" : "rows were"} left out on the Mac to keep the report short. The most important rows come first.</p>}
    {report.withheld > 0 && <p className={styles.note}>{report.withheld} {report.withheld === 1 ? "piece of text was" : "pieces of text were"} withheld on the Mac because {report.withheld === 1 ? "it" : "they"} looked private.</p>}
    {report.caveats.length > 0 && <details className={styles.more}><summary>What this report cannot tell you</summary>
      <ul className={styles.howto}>{report.caveats.map((caveat, index) => <li key={index}>· {caveat}</li>)}</ul></details>}
    <p className={styles.note}>This is a suggestion from a read-only check. It approves nothing and changes no rating, backlog item or release gate: a founder decides what to do with it.</p>
  </section>;
}

function Limits({ plan }: { plan: KnownPlan }) {
  const { limits } = plan;
  const rows: [string, string][] = [["Agent starts", limits.starts && limits.starts + (plan.loop ? " in the first round" : "")],
    [plan.loop ? "Most starts, all rounds" : "Most starts with corrections", limits.maxStarts],
    ["Rounds", plan.loop?.rounds ?? ""], ["Time for all rounds", plan.loop ? plan.loop.hours + " h" : ""],
    ["Sessions", limits.sessions], ["Tasks", limits.tasks], [plan.loop ? "Time for one round" : "Time limit", limits.minutes && limits.minutes + " min"],
    ["Corrections", limits.corrections && limits.corrections + " per task" + (plan.loop ? " and round" : "")],
    ["Local model tasks", limits.localCorrections && limits.localCorrections + " correction · " + limits.localMinutes + " min per start"],
    ["Cloud model tasks", limits.cloudCorrections && limits.cloudCorrections + " correction · " + limits.cloudMinutes + " min per start"],
    ["When another agent takes over", limits.backupCorrections && limits.backupCorrections + " correction"],
    ["Output", plan.delivery?.opens ? "Draft pull request" : "Local patch"]];
  return <section className={base.card} aria-label="Limits">
    <h2>Limits</h2>
    <dl className={base.pairs}>{rows.filter(([, value]) => value).map(([key, value]) =>
      <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
  </section>;
}

const eventName: Record<string, string> = { plan_proposed: "Plan proposed", mac_approved: "Confirmed on the Mac",
  stopped: "Stopped on the Mac", failed: "Failed", progress: "Progress", cloud_started: "Started in the cloud", cloud_session: "Claude session", cloud_refused: "Pull request not accepted", provider_exhausted: "Out of tokens", usage: "Usage", round: "Loop" };
function History({ events, devices }: { events: WorkerEventView[]; devices: WorkerDeviceView[] }) {
  const [all, setAll] = useState(false);
  if (!events.length) return null;
  const rows = [...events].reverse();
  return <section className={styles.block} aria-label="History">
    <h2>History<small>{events.length === 1 ? "1 event" : events.length + " events"}</small></h2>
    <ul className={styles.history}>{(all ? rows : rows.slice(0, 8)).map(event => {
      const details = event.details && typeof event.details === "object" ? event.details as Record<string, unknown> : {};
      const detail = (event.kind === "progress" || event.kind === "cloud_refused") && typeof details.text === "string" ? details.text
        : (event.kind === "cloud_started" || event.kind === "cloud_session") && typeof details.stage === "string" ? (details.stage === "plan" ? "to plan" : "to build")
        : event.kind === "round" ? loopRoundsOf([event]).map(round => round.title + (round.text ? " · " + round.text : "")).join("")
        : event.kind === "failed" && typeof details.reason === "string" ? reasonText(details.reason)
          : event.kind === "stopped" && typeof details.control === "string" ? "after a founder’s " + details.control
            : (event.kind === "mac_approved" || event.kind === "plan_proposed") && typeof details.planSha256 === "string"
              ? "fingerprint " + details.planSha256.slice(0, 12)
              : event.kind === "provider_exhausted" ? exhaustedDetail(details, value => clock(value))
                : event.kind === "usage" ? usageTotalsText(readUsage(details)?.totals ?? { starts: 0, seconds: 0, input: null, output: null, reported: 0, usdEstimate: null }) : "";
      const name = event.kind === "provider_exhausted" ? exhaustedLabel(details) : eventName[event.kind] ?? event.kind.replaceAll("_", " ");
      return <li key={event.id}><span>{name}{detail && " · " + detail}</span>
        <small>{deviceName(devices, event.worker)} · {day(event.at)} {clock(event.at)}</small></li>;
    })}</ul>
    {rows.length > 8 && <button type="button" className={styles.btn} aria-expanded={all} onClick={() => setAll(value => !value)}>
      {all ? "Show fewer" : "Show all " + rows.length}</button>}
  </section>;
}

function Result({ candidate }: { candidate: unknown }) {
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return null;
  const value = candidate as Record<string, unknown>;
  const receipt = value.receipt && typeof value.receipt === "object" ? value.receipt as Record<string, unknown> : {};
  const tests = receipt.tests && typeof receipt.tests === "object" ? (receipt.tests as Record<string, unknown>).summary : null;
  // A cloud job's result: what Claude says about it, apart from what HQ checked itself.
  if (receipt.format === "threadflo-hq-cloud/receipt/1") {
    const says = receipt.says && typeof receipt.says === "object" ? receipt.says as Record<string, unknown> : {};
    const passed = Array.isArray(says.passed) ? says.passed.map(String) : [], files = Array.isArray(receipt.files) ? receipt.files.map(String) : [];
    return <section className={styles.block} aria-label="Result">
      <h2>Result<Tag tone="warn">Needs a person to look</Tag></h2>
      <dl className={styles.kv}>
        <div><dt>Claude says</dt><dd>{String(says.summary ?? "")}</dd></div>
        <div><dt>Passed, says Claude</dt><dd>{passed.join(" · ") || "Nothing named"}</dd></div>
        <div><dt>Not checked</dt><dd>{String(says.notChecked || "Nothing named")}</dd></div>
        <div><dt>Files, checked by HQ</dt><dd>{files.join(" · ")} (+{String(receipt.added ?? 0)} −{String(receipt.removed ?? 0)})</dd></div>
      </dl>
      <details className={styles.more}><summary>All receipt fields</summary><Pairs pairs={flatten(receipt)} label="Receipt" /></details>
    </section>;
  }
  const patches = Array.isArray(receipt.patches) ? receipt.patches as Record<string, unknown>[] : [];
  // HQ merged it by itself: what the Mac checked before that stands above. Nobody is asked to look any more.
  const auto = (value.ship as Record<string, unknown> | undefined)?.auto === true;
  return <section className={styles.block} aria-label="Result">
    <h2>Result<Tag tone={value.verdict === "ready" ? "ok" : auto ? "neutral" : "warn"}>
      {value.verdict === "ready" ? "Checks ran on every patch" : auto ? "No test of its own" : "Needs a person to look"}</Tag></h2>
    <dl className={styles.kv}>
      {typeof tests === "string" && <div><dt>Tests</dt><dd>{tests}</dd></div>}
      <div><dt>Patches</dt><dd>{patches.length}</dd></div>
      <div><dt>Patch set fingerprint</dt><dd><code>{String(value.artifactSha256 ?? "")}</code></dd></div>
      <div><dt>Verification key</dt><dd><code>{String(value.verificationKey ?? "")}</code></dd></div>
    </dl>
    {patches.map((patch, index) => <div key={index} className={styles.task}>
      <Glyph name="file-check-2" />
      <div><strong>{atlas[String(patch.component)]?.name ?? String(patch.component ?? "Patch")} · task {String(patch.task ?? "?")}, round {String(patch.round ?? "?")}</strong>
        <small>{Array.isArray(patch.files) ? patch.files.map(String).join(" · ") : ""}</small>
        <small>Review: {String(patch.verdict ?? "none")}</small></div>
    </div>)}
    <details className={styles.more}><summary>All receipt fields</summary><Pairs pairs={flatten(receipt)} label="Receipt" /></details>
    <p className={styles.note}>HQ holds fingerprints only. It never receives the text of a patch.</p>
  </section>;
}

/** What the job used, per task and role. From the receipt, or from the Mac's last usage event when the job stopped early. */
function Usage({ usage }: { usage: JobUsage | null }) {
  if (!usage) return null;
  return <section className={styles.block} aria-label="Usage" data-usage>
    <h2>Usage<small>{usageTotalsText(usage.totals)}</small></h2>
    {usage.rows.map((row, index) => {
      const text = usageRowText(row);
      return <div key={index} className={styles.task} data-tier={row.tier}>
        <Glyph name="clock-3" />
        <div><strong>{text.title}</strong><small>{text.detail}</small></div>
      </div>;
    })}
    <p className={styles.note}>Time is how long each agent’s process ran on the Mac. Tokens are what its CLI reported; “not reported” means it said nothing, and
      nothing is filled in. A dollar figure is the CLI’s own estimate, not a charge.</p>
  </section>;
}

// ---------------------------------------------------------------- Job page

export function JobPage({ snapshot, goal, tick, onChange }: { snapshot: MapSnapshot; goal: string; tick: unknown; onChange?: () => void }) {
  const valid = uuid.test(goal);
  const queue = useWorkerQueue(valid, goal, tick);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "warn" | "ok"; text: string; href?: string } | null>(null);
  // This page's own id for "Start it again": pressing twice starts it once.
  const [again] = useState(() => crypto.randomUUID());
  const [confirm, setConfirm] = useState<null | "cancel" | "release_stalled" | "release_to_any_mac">(null);
  const job = queue.data?.jobs.find(item => item.goal === goal);
  const devices = queue.data?.devices ?? [];
  if (!valid) return <JobFrame title="Job"><p>This job link is not valid.</p></JobFrame>;
  if (queue.status === "loading") return <JobFrame title="Job"><p role="status">Loading the job…</p></JobFrame>;
  if (queue.status === "unset") return <JobFrame title="Job">{notSetUp}</JobFrame>;
  if (queue.status === "failed") return <JobFrame title="Job"><div role="status" className={styles.calm}><p>Couldn’t load this job.</p>
    <button type="button" className={styles.btn} onClick={queue.reload}>Retry</button></div></JobFrame>;
  if (!job) return <JobFrame title="Job"><p>This job is not in your HQ queue. It may belong to a session you have not joined.</p></JobFrame>;

  const title = titleOf(snapshot, job);
  const plan = readPlan(job.plan);
  const known = plan?.kind === "plan" ? plan : null;
  const status = jobStatus(job, devices);
  const asking = needsApproval(job);
  const approved = isApproved(job);
  const leased = isLeased(job);
  const holder = job.worker ? deviceName(devices, job.worker) : null;
  const proposer = deviceName(devices, job.proposedBy, job.proposedByName);
  const target = holder ?? (job.anyDevice ? "any enrolled Mac" : proposer);
  const approver = founderLabel(snapshot, job.approvedBy);
  const byChat = queue.data?.chatActions?.some(item => item.action === "approve_plan" && item.planSha256 === job.approvedPlanSha256) ?? false;
  // A hint only: the Mac decides from the plan it derives itself.
  const size = isDigest(job.planSha256) ? jobSize(job.plan) : null;
  const prompt = snapshot.work.goals.find(item => item.id === job.goal)?.objective ?? null;
  // A judge job reads and judges one map item. It has its own plan and its own result, and the same two approvals.
  const judge = isJudgeJob(job);
  const judgePlan = judge ? readAssessPlan(job.plan) : null;
  const verdict = judge ? readVerdict(job.candidate) : null;
  // A steward job runs one read-only check with no agent. Its report must be about the check and commit HQ queued.
  const steward = isStewardJob(job);
  const stewardPlan = steward ? readStewardPlan(job.plan) : null;
  const report = steward && job.steward ? readStewardReport(job.candidate, job.steward) : null;
  const checkName = steward && stewardPlan ? stewardChecks[stewardPlan.agent].title.toLowerCase() : "the check";

  const delivery = jobDelivery(job);
  const ship = jobShip(job);
  // A small change of HQ's own, until HQ leaves it to a founder or a newer version replaces it.
  const hqMerges = Boolean(job.own) && job.approvedBy === hqItself && onOwnList(job.plan) && ship?.own?.state !== "leave" && !["replaced", "close", "closing"].includes(ship?.state ?? "");
  const opening = Boolean(delivery) && job.state === "candidate_ready";
  const usable = Boolean(devices.find(device => device.id === job.worker && !device.revokedAt));
  const canDeliver = canRequestPullRequest(job) && usable;

  /** The same words, item and place as a new job. Its plan is made afresh and needs approval. This one is then put away. */
  async function startAgain() {
    setBusy(true);
    setMessage(null);
    const result = await command({ action: "job_retry", goal, key: again });
    setBusy(false);
    setMessage(result.ok ? { tone: "ok", text: "Started again as a new job. Its plan comes first and needs your approval.", href: typeof result.value.goal === "string" ? jobUrl(result.value.goal) : undefined }
      : { tone: "warn", text: errorText(result.error) });
    queue.reload();
    onChange?.();
  }

  async function act(action: string, extra: Record<string, unknown> = {}) {
    setBusy(true);
    setMessage(null);
    const result = await command({ action, goal, ...extra });
    setBusy(false);
    if (result.ok) {
      setMessage({ tone: "ok", text: { approve_plan: "Plan approved. " + (job?.cloud ? "Claude starts building it in the cloud now." : size?.size === "small" ? "It starts by itself where the Mac runs small jobs without asking. Otherwise the Mac asks a person first." : "The Mac asks a person to confirm the same plan before it runs."),
        pause: "Pause sent.", resume: "Resumed.", cancel: "Cancel sent.", dismiss: "Put away. It no longer shows as stopped.", release_to_any_mac: "Any enrolled Mac can now take this plan.",
        merge_pull_request: "Merge asked. The Mac checks it once more and merges it when its current work is done.",
        check_pull_request: "Asked. The Mac checks it against main when its current work is done.",
        change_pull_request: "A new version is queued. It is a new job on Work, and its plan needs your approval.",
        open_pull_request: "Asked. The Mac that has the patches checks them again and opens the draft.",
        release_stalled: "Released. The job is back in the queue and starts over." }[action] ?? "Done." });
    } else setMessage({ tone: "warn", text: errorText(result.error) });
    queue.reload();
    // The count beside Today follows at once, not at the next refresh.
    onChange?.();
  }

  const session = job.cloud ? lastSession(queue.data?.events ?? []) : null;
  const heading = asking ? "Review the plan" : job.state === "awaiting_plan_approval" ? (job.cloud ? "Starting in the cloud" : "Waiting for the Mac")
    : status.label.startsWith("Failed") ? "Failed" : status.label;
  const cloudLead = !job.cloud ? null : asking ? "Claude read the code in the cloud and proposes this plan. Approving it starts the build there at once. No Mac is asked."
    : job.state === "awaiting_plan_approval" ? `${approver} approved this plan. Claude starts building it in the cloud in a moment.`
    : job.state === "queued" ? "HQ asks Claude to read the code in the cloud and propose a plan. Nothing is built before you approve it."
    : job.state === "claimed" ? "Claude is reading the code in the cloud and writes a plan. Nothing is built before you approve it."
    : job.state === "running" ? "Claude is building the approved plan in the cloud. HQ takes its pull request only if it changes nothing else."
    : job.state === "awaiting_delivery" ? "Claude built it and opened a draft pull request. HQ checked on GitHub that only planned files changed. A founder reviews and merges it on GitHub."
    : job.state === "stalled" ? "The cloud session did not answer in time. Look at it in Claude, then release this job to start over, or cancel it."
    : null;
  const lead = cloudLead ?? (judge && asking ? `${proposer} proposed this plan: two agents judge the item against its manifesto, reading only. Approving it here lets ${job.anyDevice ? "an enrolled Mac" : "that Mac"} start it: by itself where that Mac runs small jobs without asking, otherwise after a person confirms the same plan there.`
    : judge && job.state === "queued" ? "No Mac has claimed this job yet. An enrolled Mac that accepts HQ jobs claims it and proposes the plan: which two agents judge."
    : judge && job.state === "running" ? `${holder ?? "A Mac"} is judging: two agents read the code, one after the other, and change nothing.`
    : judge && (job.state === "candidate_ready" || job.state === "awaiting_delivery") ? "Both agents answered. Their verdict is below. It is a suggestion until a founder approves a rating."
    : steward && asking ? `${proposer} proposed this plan: one read-only check, with no agent. Approving it here lets ${job.anyDevice ? "an enrolled Mac" : "that Mac"} start it: by itself where that Mac runs small jobs without asking, otherwise after a person confirms the same plan there.`
    : steward && job.state === "queued" ? "No Mac has claimed this job yet. An enrolled Mac that accepts HQ jobs claims it and proposes the plan. A check that needs GitHub stops here if that Mac has no signed-in gh."
    : steward && job.state === "running" ? `${holder ?? "A Mac"} is running ${checkName}. It only reads.`
    : steward && (job.state === "candidate_ready" || job.state === "awaiting_delivery") ? (report ? "The check finished. Its report is below. It is a suggestion: nothing was changed and nothing is approved by it."
      : "The check finished, but what the Mac sent is not a report HQ accepts for this job, so nothing is shown.")
    : asking ? `${proposer} proposed this plan from the prompt. Approving it here lets ${job.anyDevice ? "an enrolled Mac" : "that Mac"} start it: ${size?.size === "small" ? "by itself where that Mac runs small jobs without asking, otherwise after a person confirms the same plan there" : "after a person confirms the same plan there"}.`
    : job.state === "awaiting_plan_approval" ? `${approver} approved this plan ${job.approvedBy === hqItself ? "by itself" : "in HQ"}${job.approvedAt ? " at " + clock(job.approvedAt) + " on " + day(job.approvedAt) : ""}. It waits for ${target}: ${size?.size === "small" ? "a small job starts by itself where that is switched on, otherwise someone confirms the same plan there" : "nothing runs until someone confirms the same plan there"}.`
    : job.state === "queued" && job.picture ? "No Mac has claimed this job yet. It has a picture, so it waits for a Mac with the newest HQ app that accepts HQ jobs."
    : job.state === "queued" ? "No Mac has claimed this job yet. An enrolled Mac that accepts HQ jobs claims it and proposes a plan."
    : job.state === "claimed" || job.state === "discovery" ? `${holder ?? "A Mac"} claimed this job and is making a plan. Nothing runs until the plan is approved.`
    : job.state === "running" ? `${holder ?? "A Mac"} is running the approved plan and reports to HQ every 20 seconds.`
    : job.state === "candidate_ready" || job.state === "awaiting_delivery" ? (delivery?.state === "opened" ? "The run finished and has a pull request. Where it stands is below. " + (hqMerges ? ship?.state === "merged" ? "" : "HQ merges it by itself when everything passed." : "Nothing is merged without a founder’s press.")
      : "The run finished and its result is recorded. HQ keeps the fingerprints and the receipt; the patches are on the Mac.")
    : job.state === "paused" ? (job.planSha256 ? "No Mac is working on this job. Resuming returns the plan to the approval wait, and the Mac that proposed it must give its go-ahead again."
      : "No Mac is working on this job. Resuming returns it to the queue.")
    : job.state === "stalled" ? `${holder ?? "The Mac"} stopped reporting${job.stalledAt ? " at " + clock(job.stalledAt) : ""}. The same Mac can pick it up again within 10 minutes. After that, release it to start over, or cancel it.`
    : job.state === "failed" ? `The job stopped because ${reasonText(job.reason)}. Nothing more runs for it.`
    : job.state === "cancelled" ? (job.reason ? `The job stopped because ${reasonText(job.reason)}. A founder has put it away, and nothing more runs for it.` : "This job was cancelled. Nothing more runs for it.") : "");

  const canPause = (leased && !opening && !job.control && !job.cloud) || job.state === "queued" || job.parked;
  const canResume = job.state === "paused" || (leased && job.control === "pause");
  // A job with a pull request has nothing left to cancel here: close the draft on GitHub instead.
  const canCancel = !opening && delivery?.state !== "opened" && ((leased && job.control !== "cancel") || job.parked || ["queued", "paused", "stalled", "awaiting_delivery"].includes(job.state));
  const canRelease = job.parked && !job.anyDevice && !job.cloud;
  const mac = devices.find(device => device.id === (job.worker ?? job.proposedBy));

  return <div className={`${base.surface} ${styles.hq}`}>
    <div className={base.body}>
      <Crumbs current={title} />
      <Steps job={job} />
      <header className={styles.head}><h1>{heading}</h1>{!asking && heading !== status.label && <Tag tone={status.tone}>{status.label}</Tag>}</header>
      <p className={styles.lead}>{lead}</p>
      {session && <p className={styles.notice} data-session><a href={session} target="_blank" rel="noreferrer">Open the session in Claude ↗</a> Only the founder whose Claude account runs it can open it.{job.state === "cancelled" && " HQ cannot stop it from here: stop it there if it is still working."}</p>}
      {judge && <p className={styles.notice} data-read-only>This job only reads and judges. Nothing is built, changed, pushed or deployed.</p>}
      {steward && <p className={styles.notice} data-read-only>This job only reads and reports. No agent starts, and nothing is built, changed, pushed or deployed.</p>}
      {job.own && <p className={styles.notice} data-own>HQ started this job by itself. {founderLabel(snapshot, job.own.by)} allowed that on <Link href={workUrl} prefetch={false}>Work</Link>.{asking && ownPlan(job.plan) && " It may not approve this plan itself, because " + ownPlan(job.plan) + "."}</p>}
      {job.control && <p className={styles.notice} role="status">{job.control === "pause" ? "Pause requested." : "Cancel requested."} {holder ?? "The Mac"} stops at its next checkpoint and confirms.</p>}
      {job.state === "failed" && <p className={styles.notice} data-tone="warn">Reason code: <code>{job.reason ?? "none"}</code></p>}
      {/* Where code goes, said outside the plan too: an approved plan is folded away below. */}
      {known && sentTo(known) && <p className={styles.notice} role="note" data-sent-to>{sentTo(known)}</p>}
      {known && <GoalCard plan={known} mac={proposer} prompt={prompt && !prompt.startsWith("HQ V5:") ? prompt : null} />}
      {known && <Told plan={known} job={job} />}
      {!judge && !steward && <LoopBlock job={job} plan={known} events={queue.data?.events ?? []} />}
      {size && !job.candidate && !job.macApproved && !judge && !steward && <p className={styles.notice} role="note" data-size={size.size}>{sizeLine(size)}</p>}
      {partConfirms(job.plan) && !job.candidate && <p className={styles.notice} role="note" data-confirms>Approving also says this is done: {partConfirms(job.plan)}</p>}
      {known && !job.candidate && <PlanEnd plan={known} own={!job.own || job.approvedBy !== hqItself ? null : onOwnList(job.plan) ? "merge" : "build"} />}
      {!judge && !steward && Boolean(job.candidate) && <PullRequest delivery={delivery} own={hqMerges} mac={holder ?? proposer} online={Boolean(mac && isOnline(mac))} can={canDeliver} busy={busy}
        ship={ship} open={() => act("open_pull_request")}>
        <ShipBlock ship={ship} checks={canCheck(job) && usable && !isPartJob(job)} change={canChange(job) && job.kind === "note" && usable} busy={busy} act={act} mac={holder ?? proposer} who={ship?.by ? founderLabel(snapshot, ship.by) : null} />
      </PullRequest>}
      {approved && (job.state === "awaiting_plan_approval" || job.state === "running" || job.macApproved) && <section className={styles.block} aria-label="Approvals">
        <h2>Approvals</h2>
        <div className={styles.approval}><CircleCheck size={16} aria-hidden="true" data-done />
          <span><strong>Approved in HQ</strong><small>{approver}{job.approvedBy === hqItself && ", by itself"}{byChat && " · from a chat"} · {day(job.approvedAt)} {clock(job.approvedAt)} · fingerprint {job.approvedPlanSha256?.slice(0, 12)}</small></span>
          <Tag tone="ok">Done</Tag></div>
        {!job.cloud && <div className={styles.approval}>{job.macApproved ? <CircleCheck size={16} aria-hidden="true" data-done /> : <Clock3 size={16} aria-hidden="true" />}
          <span><strong>{job.macAutomatic ? "Small job, started without a click" : "Confirm on " + target}</strong><small>{job.macApproved ? (job.macAutomatic ? target + " started it by itself " : "Confirmed ") + day(job.macApprovedAt) + " " + clock(job.macApprovedAt)
            : "The Mac shows the plan, files, limits and the same fingerprint"}</small></span>
          <Tag tone={job.macApproved ? "ok" : "accent"}>{job.macApproved ? "Done" : "Waiting"}</Tag></div>}
        <div className={styles.approval}><Play size={16} aria-hidden="true" />
          <span><strong>{judge ? "Judge, read only" : steward ? "Run check, read only" : job.cloud ? "Build in the cloud" : "Run"}</strong><small>{job.cloud ? "Starts only after the approval" : "Starts only after the approval and the Mac’s go-ahead"}</small></span>
          <Tag tone={job.state === "running" ? "accent" : job.candidate ? "ok" : "neutral"}>{job.state === "running" ? (judge ? "Judging" : steward ? "Checking" : "Running") : job.candidate ? "Done" : "Not started"}</Tag></div>
      </section>}
      {judgePlan ? <JudgePlan plan={judgePlan} /> : stewardPlan ? <StewardPlanSection plan={stewardPlan} /> : plan && (asking || !approved || plan.kind !== "plan" ? <PlanSection plan={plan} />
        : <details className={`${styles.more} ${styles.block}`}><summary>Approved plan · {plan.tasks.length === 1 ? "1 task" : plan.tasks.length + " tasks"}</summary><PlanSection plan={plan} /></details>)}
      {verdict ? <JudgeResult goal={goal} verdict={verdict} snapshot={snapshot} /> : report ? <StewardResult report={report} />
        : !steward && <Result candidate={job.candidate} />}
      <Usage usage={jobUsage(job, queue.data?.events ?? [])} />
      <Fingerprint job={job} approved={approved} />
      {message && <p className={styles.notice} data-tone={message.tone} role="status">{message.text}{message.href && <> <Link href={message.href} prefetch={false}>Open the new job ›</Link></>}</p>}
      <div className={styles.actions}>
        {job.state === "failed" && job.kind === "note" && <button type="button" className={styles.btn} data-primary disabled={busy} onClick={startAgain}>Start it again</button>}
        {job.state === "failed" && <button type="button" className={styles.btn} disabled={busy} onClick={() => act("dismiss")}>Dismiss</button>}
        {asking && isDigest(job.planSha256) && <button type="button" className={styles.btn} data-primary disabled={busy}
          onClick={() => act("approve_plan", { planSha256: job.planSha256 })}><CircleCheck size={16} aria-hidden="true" />Approve plan</button>}
        {canPause && <button type="button" className={styles.btn} disabled={busy} onClick={() => act("pause")}>Pause</button>}
        {canResume && <button type="button" className={styles.btn} disabled={busy} onClick={() => act("resume")}>Resume</button>}
        {canCancel && <button type="button" className={styles.btn} disabled={busy} onClick={() => setConfirm("cancel")}>{verdict ? "Discard verdict" : report ? "Discard report" : "Cancel"}</button>}
        {canRelease && !asking && <button type="button" className={styles.btn} disabled={busy} onClick={() => setConfirm("release_to_any_mac")}>Release to any Mac</button>}
        {job.state === "stalled" && <button type="button" className={styles.btn} disabled={busy} onClick={() => setConfirm("release_stalled")}>Release stalled job</button>}
        {asking && <small>{job.cloud ? "Approving starts the build in the cloud." : size?.size === "small" ? "A small job starts by itself if that Mac allows it. Otherwise the Mac asks first." : "Approving runs nothing. The Mac still asks before it starts."}</small>}
        {busy && <small role="status">Sending…</small>}
      </div>
      <History events={queue.data?.events ?? []} devices={devices} />
      <SlackBlock queue={queue} snapshot={snapshot} />
    </div>
    <aside className={base.rail}>
      {asking && known && <Limits plan={known} />}
      {asking ? <section className={base.card} aria-label="Proposed by">
        <h2>Proposed by</h2>
        <dl className={base.pairs}>
          <div><dt>{job.cloud ? "Where" : "Mac"}</dt><dd>{proposer}</dd></div>
          {(known?.base || stewardPlan?.base) && <div><dt>Commit</dt><dd>{(known?.base || stewardPlan?.base || "").slice(0, 8)}</dd></div>}
          {!job.cloud && <div><dt>Can run it</dt><dd>{job.anyDevice ? "Any enrolled Mac" : "This Mac only"}</dd></div>}
        </dl>
        {canRelease && <button type="button" className={styles.link} disabled={busy} onClick={() => setConfirm("release_to_any_mac")}>Release to any Mac</button>}
      </section> : (mac || holder) && <section className={base.card} aria-label="Mac">
        <h2>{mac?.name ?? holder}</h2>
        <dl className={base.pairs}>
          {mac && <div><dt>Status</dt><dd className={styles.plain}>{mac.revokedAt ? <Tag tone="warn">Revoked</Tag>
            : isOnline(mac) ? <Tag tone="ok">Online</Tag> : <Tag tone="warn">Asleep or offline</Tag>}</dd></div>}
          {mac && <div><dt>Last seen</dt><dd>{relativeTime(mac.lastSeenAt)}</dd></div>}
          {job.leaseExpiresAt && <div><dt>Lease until</dt><dd>{clock(job.leaseExpiresAt, true)}</dd></div>}
          {(known?.base || stewardPlan?.base) && <div><dt>Commit</dt><dd>{(known?.base || stewardPlan?.base || "").slice(0, 8)}</dd></div>}
          {!job.cloud && <div><dt>Can run it</dt><dd>{job.anyDevice ? "Any enrolled Mac" : "This Mac only"}</dd></div>}
        </dl>
        {job.state === "awaiting_plan_approval" && !job.cloud && <small>The plan stays approved while the Mac sleeps. It asks to confirm when it wakes.</small>}
      </section>}
      {!asking && known && <Limits plan={known} />}
    </aside>
    {confirm && <Confirm close={() => setConfirm(null)} run={() => act(confirm)}
      {...{ cancel: verdict ? { title: "Discard this verdict?", body: "HQ stops showing it for the item. The job cannot be restarted: ask the agents to judge again when you want a new verdict.", action: "Discard verdict" }
        : report ? { title: "Discard this report?", body: "HQ stops using it, and an evaluation run is no longer compared with it. The job cannot be restarted: run the check again when you want a new report.", action: "Discard report" }
        : { title: "Cancel this job?", body: job.cloud && leased ? "HQ takes nothing more from the cloud session. It may keep working until you stop it in Claude. A cancelled job cannot be restarted." : leased ? `${holder ?? "The Mac"} stops at its next checkpoint and confirms. A cancelled job cannot be restarted.` : "Nothing more runs for it. A cancelled job cannot be restarted.", action: "Cancel job" },
        release_to_any_mac: { title: "Release to any Mac?", body: `The plan was made against ${proposer}'s checkout. Any enrolled Mac on the same commit can then claim it, and a person must still confirm it there.`, action: "Release" },
        release_stalled: { title: "Release the stalled job?", body: `Only do this if ${holder ?? "the Mac"} has stopped. The job goes back to the queue and starts over: a new plan and new approvals.`, action: "Release" } }[confirm]} />}
  </div>;
}

function JobFrame({ title, children }: { title: string; children: ReactNode }) {
  return <div className={`${base.surface} ${styles.hq}`}>
    <div className={base.body}><Crumbs current={title} />{children}</div>
  </div>;
}

// ---------------------------------------------------------------- Macs

export function MacsPage({ tick }: { tick: unknown }) {
  const queue = useWorkerQueue(true, null, tick);
  // The code lives only in this component's memory: never in the URL, storage or logs.
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [revoke, setRevoke] = useState<WorkerDeviceView | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!code) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [code]);
  const left = code ? countdown(code.expiresAt, now) : "";
  const devices = queue.data?.devices ?? [];
  const enrolled = devices.filter(device => !device.revokedAt);
  const revoked = devices.filter(device => device.revokedAt);

  async function enrol() {
    setBusy(true); setMessage(null);
    const result = await command({ action: "enrol_code" });
    setBusy(false);
    if (result.ok && typeof result.value.code === "string" && typeof result.value.expiresAt === "string") {
      setCode({ code: result.value.code, expiresAt: result.value.expiresAt });
      setNow(Date.now());
    } else setMessage(result.ok ? errorText("failed") : result.error === "workspace_unavailable"
      ? "HQ can’t make enrolment codes yet: the worker signing secret is not set on this HQ." : errorText(result.error));
  }
  async function revokeDevice(device: WorkerDeviceView) {
    setBusy(true); setMessage(null);
    const result = await command({ action: "revoke_device", device: device.id });
    setBusy(false);
    setMessage(result.ok ? device.name + " is revoked. It stops at its next request." : errorText(result.error));
    queue.reload();
  }

  return <div className={`${base.surface} ${styles.hq}`}>
    <div className={base.body}>
      <Crumbs current="Macs" />
      <header className={styles.head}>
        <div><h1>Macs</h1><p>Macs that can run approved work. Each one is enrolled with a one-time code.</p></div>
        {queue.status === "ready" && <button type="button" className={styles.btn} data-primary disabled={busy} onClick={enrol}>
          <Plus size={16} aria-hidden="true" />{code ? "New code" : "Enrol a Mac"}</button>}
      </header>
      {queue.status === "loading" ? <p role="status">Loading Macs…</p> : queue.status === "unset" ? notSetUp
        : queue.status === "failed" ? <div role="status" className={styles.calm}><p>Couldn’t load Macs.</p>
          <button type="button" className={styles.btn} onClick={queue.reload}>Retry</button></div> : <>
          {code && <div className={styles.code} aria-live="polite">
            <div><small>One-time code</small><small>{left === "Expired" ? "Expired" : "Expires in " + left}</small></div>
            <strong data-expired={left === "Expired" || undefined} aria-label={left === "Expired" ? "Expired code" : "Code " + code.code.split("").join(" ")}>
              {formatCode(code.code)}</strong>
            <p>{left === "Expired" ? "This code has expired. Choose New code to make another."
              : "On the Mac, open the HQ menu, choose Enrol this Mac…, and enter this code and a name. It works once."}</p>
          </div>}
          {message && <p className={styles.notice} role="status">{message}</p>}
          <section className={styles.block} aria-label="Enrolled">
            <h2>Enrolled<small>{enrolled.length}</small></h2>
            {!enrolled.length ? <p>No Mac is enrolled yet.</p> : enrolled.map(device => <div key={device.id} className={styles.device}>
              <Monitor size={16} aria-hidden="true" />
              <span><strong>{device.name}</strong>
                <small>Enrolled {day(device.enrolledAt)} · last seen {relativeTime(device.lastSeenAt, now)}{isOnline(device, now) ? " · online" : ""}</small></span>
              <button type="button" className={styles.btn} disabled={busy} onClick={() => setRevoke(device)}>Revoke</button>
            </div>)}
          </section>
          {revoked.length > 0 && <section className={styles.block} aria-label="Revoked">
            <h2>Revoked</h2>
            {revoked.map(device => <div key={device.id} className={styles.device} data-revoked>
              <Monitor size={16} aria-hidden="true" />
              <span><strong>{device.name}</strong><small>Revoked {day(device.revokedAt)} · enrolled {day(device.enrolledAt)}</small></span>
              <Tag tone="neutral">Revoked</Tag>
            </div>)}
          </section>}
        </>}
    </div>
    <aside className={base.rail}>
      <section className={base.card} aria-label="What an enrolled Mac can do">
        <h2>What an enrolled Mac can do</h2>
        <ul className={styles.howto}>
          <li>· Claim a queued job and propose a plan</li>
          <li>· Run a plan only after it is approved, and after a person confirms it there. A Mac can be set to skip that click for small jobs</li>
          <li>· Work in throwaway copies; never pushes or deploys</li>
          <li>· Send back a fingerprint and a receipt, not code</li>
        </ul>
        <small>Revoking takes effect on the Mac’s next request.</small>
      </section>
    </aside>
    {revoke && <Confirm title={"Revoke " + revoke.name + "?"} action="Revoke" close={() => setRevoke(null)} run={() => revokeDevice(revoke)}
      body="It can no longer claim, report or refresh its access. A plan it proposed stays parked until you release it to any Mac or cancel it. To use it again, enrol it with a new code." />}
  </div>;
}

/**
 * Rows for Today's "Needs you": jobs whose plan waits for a founder's approval, then approved plans that wait for a
 * Mac. Together they are the count beside Today and in the tab title.
 */
export function approvalRows(snapshot: MapSnapshot, queue: Queue, rowClass: string, actionClass: string) {
  if (queue.status !== "ready" || !queue.data) return [];
  const { devices, jobs } = queue.data;
  const kind = (job: WorkerJobView) => isJudgeJob(job) ? "judge job, read only" : isStewardJob(job) ? "steward job, read only" : "HQ job";
  return [...jobs.filter(needsApproval).map(job => <Link key={"job:" + job.goal} href={jobUrl(job.goal)} prefetch={false} className={rowClass}>
    <Glyph name="clock-3" />
    <span><strong>{titleOf(snapshot, job)}</strong>
      <small>Plan approval · {kind(job)} · proposed by {deviceName(devices, job.proposedBy, job.proposedByName)}</small></span>
    <span className={actionClass}>Review</span>
  </Link>), ...jobs.filter(awaitsMac).map(job => <Link key={"mac:" + job.goal} href={jobUrl(job.goal)} prefetch={false} className={rowClass} data-awaits-mac>
    <Glyph name="monitor" />
    <span><strong>{titleOf(snapshot, job)}</strong>
      <small>{job.small ? "Approved, small" : "Approved, confirm it there"} · {kind(job)} · waiting for {job.anyDevice ? "an enrolled Mac" : deviceName(devices, job.worker ?? job.proposedBy, job.proposedByName)}</small></span>
    <span className={actionClass}>Open</span>
  </Link>)];
}
