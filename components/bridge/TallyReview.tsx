"use client";

import { useState } from "react";
import { Alert, Badge, Button, Empty, Screen } from "@/components/threadflo/ui";
import type { ReviewEntry, TallyReview } from "@/lib/bridge/tally-review";

const rupees = (amount: number | null) => (amount === null ? "" : `₹${amount.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`);
const day = (date: string | null) => {
  if (!date || !/^\d{4}-\d{2}-\d{2}/.test(date)) return "";
  return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${date.slice(0, 10)}T00:00:00Z`));
};

function Entry({ entry, problem }: { entry: ReviewEntry; problem?: string }) {
  return (
    <li className="tf-tally-entry">
      <div>
        <strong>{[entry.kindLabel, entry.reference].filter(Boolean).join(" · ")}</strong>
        <span>{[day(entry.date), problem].filter(Boolean).join(" · ")}</span>
      </div>
      <b>{rupees(entry.amount)}</b>
    </li>
  );
}

export function TallyReviewScreen({ initial, backTo }: { initial: TallyReview | null; backTo: string }) {
  const [review, setReview] = useState(initial);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState("");

  async function act(key: string, body: Record<string, unknown>) {
    setBusy(key);
    setError("");
    try {
      const response = await fetch("/api/bridge/tally-review", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const next = await response.json().catch(() => ({})) as TallyReview & { error?: string };
      if (!response.ok) throw new Error(next.error || "That didn't work. Try again.");
      setReview(next);
      setConfirming("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "That didn't work. Try again.");
    } finally {
      setBusy("");
    }
  }

  return (
    <Screen title="Entries for Tally" back={backTo} detail>
      {!review ? (
        <Alert title="Entries can't be shown right now" tone="watch"><p>Try again in a moment.</p></Alert>
      ) : review.connections.length === 0 ? (
        <div className="tf-card tf-bridge-empty">
          <Empty title="Automatic Tally entries are off">
            Switch them on in Threadflo Bridge on the shop computer. You can then check entries here before they go to Tally.
          </Empty>
        </div>
      ) : review.connections.map((connection) => {
        const { waiting, needsReview, today } = connection;
        const holding = connection.mode === "review";
        return (
          <div className="tf-stack" key={connection.id} data-testid="tally-review" data-mode={connection.mode}>
            <div className="tf-card tf-tally-head">
              <div>
                <strong>{connection.company || connection.name}</strong>
                <p>{holding ? "Entries wait here until you send them." : "Entries go to Tally as soon as they are recorded."}</p>
              </div>
              <Badge tone={holding ? "watch" : "healthy"}>{holding ? "Checking first" : "Sending automatically"}</Badge>
            </div>

            {holding ? (
              <>
                <div className="tf-eyebrow">Waiting for your check · {waiting.count}</div>
                {waiting.count === 0 ? (
                  <div className="tf-card tf-bridge-intro"><p>Nothing is waiting. New sales, purchases, payments and returns will appear here.</p></div>
                ) : (
                  <ul className="tf-card tf-tally-list">
                    {waiting.entries.map((entry) => <Entry key={entry.id} entry={entry} />)}
                    {waiting.more ? <li className="tf-tally-more">and {waiting.more} more</li> : null}
                  </ul>
                )}
                {review.canManage && waiting.count > 0 ? (
                  <Button variant="primary" className="tf-bridge-connect" loading={busy === `release:${connection.id}`} onClick={() => void act(`release:${connection.id}`, { action: "release", connectionId: connection.id, through: waiting.through })}>
                    Send {waiting.count} {waiting.count === 1 ? "entry" : "entries"} to Tally
                  </Button>
                ) : null}
              </>
            ) : null}

            {needsReview.count ? (
              <>
                <div className="tf-eyebrow">Needs a person · {needsReview.count}</div>
                <ul className="tf-card tf-tally-list">
                  {needsReview.entries.map((entry) => <Entry key={entry.id} entry={entry} problem={entry.problem} />)}
                </ul>
              </>
            ) : null}

            <div className="tf-eyebrow">Today</div>
            <div className="tf-card tf-tally-today">
              <div><b>{today.accepted}</b><span>Accepted by Tally</span></div>
              <div><b>{today.onTheWay}</b><span>On the way</span></div>
              <div><b>{today.failed}</b><span>Not accepted</span></div>
              <div><b>{today.uncertain}</b><span>Check in Tally</span></div>
            </div>
            {today.uncertain ? <Alert title={`${today.uncertain} ${today.uncertain === 1 ? "entry" : "entries"} may or may not be in Tally`} tone="watch"><p>Tally did not answer in time. Look for it in Tally before anyone enters it again. Threadflo never sends it twice by itself.</p></Alert> : null}
            {today.problems.map((problem) => <Alert key={problem.title} title={problem.title} tone="urgent"><p>{problem.count} {problem.count === 1 ? "entry" : "entries"} today.</p></Alert>)}

            {review.canManage ? (
              confirming === connection.id ? (
                <div className="tf-card tf-bridge-intro">
                  <strong>{holding ? "Send entries automatically from now on?" : "Check entries before they go to Tally?"}</strong>
                  <p>{holding ? `${waiting.count ? `The ${waiting.count} waiting ${waiting.count === 1 ? "entry goes" : "entries go"} to Tally now, and new ones` : "New entries"} will go as soon as they are recorded.` : "Entries already on the way still go. New ones wait here until you send them."}</p>
                  <div className="tf-setup-actions">
                    <Button variant="primary" loading={busy === `mode:${connection.id}`} onClick={() => void act(`mode:${connection.id}`, { action: "mode", connectionId: connection.id, mode: holding ? "live" : "review" })}>{holding ? "Send automatically" : "Check first"}</Button>
                    <Button onClick={() => setConfirming("")}>Cancel</Button>
                  </div>
                </div>
              ) : (
                <Button onClick={() => setConfirming(connection.id)}>{holding ? "Send automatically from now on" : "Check entries before they go to Tally"}</Button>
              )
            ) : <p className="tf-meta">Only an owner or admin can send entries or change this.</p>}
          </div>
        );
      })}
      {error ? <p className="tf-bridge-error" role="alert">{error}</p> : null}
    </Screen>
  );
}
