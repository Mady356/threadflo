"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { MessageSquare } from "lucide-react";
import { atlas } from "@/lib/living-map/atlas";
import { mapHref } from "@/lib/living-map/component-workspace";
import { errorText } from "@/lib/living-map/hq-work";
import { isUnfiled, readSlackView, slackBoundary, slackFiledText, slackPlain, slackStateText, type SlackMessageView } from "@/lib/living-map/hq-slack-view";
import { command, jobUrl, Tag, titleOf, type Queue } from "./hq-work";
import type { MapSnapshot } from "./map-model";
import base from "./overview.module.css";
import styles from "./hq-work.module.css";

const when = (value: string) => new Date(value).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const itemName = (snapshot: MapSnapshot | null, id: string) =>
  atlas[id]?.name ?? snapshot?.registry.components.find(item => item.id === id)?.name ?? id;

/** One message: who wrote it and when, its words (or why they are withheld), and where HQ filed it. */
function Message({ message, snapshot, queue, where, children }: { message: SlackMessageView; snapshot: MapSnapshot | null; queue: Queue;
  where: boolean; children?: ReactNode }) {
  const job = message.goal ? queue.data?.jobs.find(item => item.goal === message.goal) : null;
  const filed = slackFiledText(message);
  return <div className={styles.approval} data-slack={message.ts}>
    <MessageSquare size={16} aria-hidden="true" />
    <span>
      <strong>{message.author ?? "Someone in Slack"}</strong>
      <small>{when(message.at)}{message.edited && " · edited"}{message.threadTs && " · in a thread"}</small>
      {message.withheld ? <p className={styles.slack} data-withheld>Withheld: it looked like it held a file path or a key. Read it in Slack.</p>
        : <p className={styles.slack}>{slackPlain(message.text ?? "")}</p>}
      {message.files && <small>Had files. HQ does not fetch them.</small>}
      {where && (message.component || message.goal) && <small>
        About {message.component && <Link href={mapHref(message.component) + "&explore=1"} prefetch={false}>{itemName(snapshot, message.component)}</Link>}
        {message.component && message.goal && " and "}
        {message.goal && <Link href={jobUrl(message.goal)} prefetch={false}>{job && snapshot ? titleOf(snapshot, job) : "an HQ job"}</Link>}
      </small>}
      {filed && <small>{filed}</small>}
      {children}
    </span>
    <a className={styles.btn} href={message.permalink} target="_blank" rel="noreferrer">Open in Slack ↗</a>
  </div>;
}

/** "Attach to…" for an unfiled message: a map item or a job this founder can read, or "Not about anything". */
function FileControl({ message, snapshot, queue, done }: { message: SlackMessageView; snapshot: MapSnapshot; queue: Queue; done: (text: string | null) => void }) {
  const [choice, setChoice] = useState("");
  const [busy, setBusy] = useState(false);
  const items = [...snapshot.registry.components].sort((a, b) => itemName(snapshot, a.id).localeCompare(itemName(snapshot, b.id)));
  const jobs = queue.data?.jobs ?? [];
  async function file(body: Record<string, unknown>) {
    setBusy(true);
    const result = await command({ action: "slack_file", ts: message.ts, ...body });
    setBusy(false);
    done(result.ok ? null : errorText(result.error));
    if (result.ok) queue.reload();
  }
  return <div className={styles.file}>
    <select className={styles.select} aria-label="Attach to" value={choice} disabled={busy} onChange={event => setChoice(event.target.value)}>
      <option value="">Attach to…</option>
      <optgroup label="Map items">{items.map(item => <option key={item.id} value={"component:" + item.id}>{itemName(snapshot, item.id)}</option>)}</optgroup>
      {jobs.length > 0 && <optgroup label="HQ jobs">{jobs.map(job => <option key={job.goal} value={"goal:" + job.goal}>{titleOf(snapshot, job)}</option>)}</optgroup>}
    </select>
    <button type="button" className={styles.btn} data-primary disabled={busy || !choice} onClick={() => {
      const [kind, ...rest] = choice.split(":");
      void file(kind === "goal" ? { target: "attach", goal: rest.join(":") } : { target: "attach", component: rest.join(":") });
    }}>Attach</button>
    <button type="button" className={styles.btn} disabled={busy} onClick={() => void file({ target: "dismiss" })}>Not about anything</button>
  </div>;
}

/**
 * "From Slack" on Today: the latest messages HQ filed, and the ones it could not file, which a founder attaches by
 * hand. Shown to founders only. When Slack is not set up it says so and why.
 */
export function FromSlack({ snapshot, queue }: { snapshot: MapSnapshot; queue: Queue }) {
  const [message, setMessage] = useState<string | null>(null);
  if (queue.status !== "ready" || !queue.data) return null;
  const view = readSlackView(queue.data.slack);
  const unfiled = view.messages.filter(isUnfiled);
  const filed = view.messages.filter(item => !isUnfiled(item));
  return <section className={`${base.section} ${styles.hq}`} aria-label="From Slack" data-slack-state={view.state}>
    <h2>From Slack{view.state === "ready" && <small>{unfiled.length ? unfiled.length + " unfiled" : "All filed"}</small>}</h2>
    {view.state !== "ready" ? <div className={styles.calm} role="status"><strong>Not set up</strong><p>{slackStateText(view)}</p></div> : <>
      {!view.messages.length && <p>No messages yet. What the founders write in the Slack channel appears here, filed under the map item or job it mentions.</p>}
      {filed.map(item => <Message key={item.ts} message={item} snapshot={snapshot} queue={queue} where />)}
      {unfiled.length > 0 && <>
        <h3 className={styles.note}>Unfiled · HQ could not tell what these are about</h3>
        {unfiled.map(item => <Message key={item.ts} message={item} snapshot={snapshot} queue={queue} where={false}>
          <FileControl message={item} snapshot={snapshot} queue={queue} done={setMessage} />
        </Message>)}
      </>}
      {message && <p className={styles.notice} data-tone="warn" role="status">{message}</p>}
      {view.channelUrl && <p className={styles.note}><a href={view.channelUrl} target="_blank" rel="noreferrer">Open the channel in Slack ↗</a></p>}
    </>}
    <p className={styles.note}>{slackBoundary}</p>
  </section>;
}

/**
 * "From Slack" on a job page or an item brief: the messages filed there. Hidden when there are none or Slack is not
 * set up, so neither page changes for a founder who does not use Slack.
 */
export function SlackBlock({ queue, snapshot, className }: { queue: Queue; snapshot: MapSnapshot | null; className?: string }) {
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (queue.status !== "ready" || !queue.data) return null;
  const view = readSlackView(queue.data.slack);
  if (view.state !== "ready" || !view.messages.length) return null;
  async function unfile(ts: string) {
    setBusy(true);
    const result = await command({ action: "slack_file", ts, target: "unfile" });
    setBusy(false);
    setMessage(result.ok ? null : errorText(result.error));
    if (result.ok) queue.reload();
  }
  return <section className={`${className ?? styles.block} ${styles.hq}`} aria-label="From Slack" data-slack-messages={view.messages.length}>
    <h2>From Slack<Tag tone="neutral">{view.messages.length === 1 ? "1 message" : view.messages.length + " messages"}</Tag></h2>
    {view.messages.map(item => <Message key={item.ts} message={item} snapshot={snapshot} queue={queue} where={false}>
      <div className={styles.file}><button type="button" className={styles.btn} disabled={busy} onClick={() => void unfile(item.ts)}>Not about this · move to Unfiled</button></div>
    </Message>)}
    {message && <p className={styles.notice} data-tone="warn" role="status">{message}</p>}
    <p className={styles.note}>{slackBoundary}</p>
  </section>;
}
