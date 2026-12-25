import { notFound } from "next/navigation";
import Link from "next/link";
import { Badge, Screen } from "@/components/threadflo/ui";
import { timeAgo } from "@/lib/bridge/format";
import { loadPilotHealth, type PilotHealth } from "@/lib/bridge/pilot-health";
import { requireOperatorUser } from "@/lib/observability/access";

export const dynamic = "force-dynamic";

const TONE = { down: "urgent", attention: "watch", healthy: "healthy", idle: "neutral" } as const;
const LABEL = { down: "Down", attention: "Needs attention", healthy: "Healthy", idle: "Idle" } as const;

function Pilot({ pilot }: { pilot: PilotHealth }) {
  const { today, week } = pilot;
  return (
    <article className="tf-card" data-testid="bridge-pilot" data-state={pilot.state}>
      <div className="tf-horizontal" style={{ justifyContent: "space-between", alignItems: "baseline" }}>
        <strong>{pilot.name}{pilot.isDemo ? " (test business)" : ""}</strong>
        <Badge tone={TONE[pilot.state]}>{LABEL[pilot.state]}</Badge>
      </div>
      <p>{pilot.headline}</p>
      {pilot.computers.length ? (
        <ul className="tf-meta">
          {pilot.computers.map((computer) => (
            <li key={computer.id}>
              {computer.name} · {computer.online ? "online now" : `last seen ${timeAgo(computer.lastSeenAt)}`} · Bridge {computer.version || "version unknown"} · {computer.os}
            </li>
          ))}
        </ul>
      ) : null}
      {pilot.accounting.length ? (
        <ul className="tf-meta">
          {pilot.accounting.map((connection) => (
            <li key={connection.id}>
              {connection.name} · {connection.problem || connection.status.replace(/_/g, " ")}{connection.lastSyncAt ? ` · last sync ${timeAgo(connection.lastSyncAt)}` : ""}
            </li>
          ))}
        </ul>
      ) : null}
      <p className="tf-meta">
        Today: {today.labelsPrinted} labels, {today.printDone} print jobs done, {today.printFailed} failed · {today.entriesDone} accounting jobs done, {today.entriesFailed} failed
      </p>
      <p className="tf-meta">
        Last 7 days: {week.printDone} print jobs done, {week.printFailed} failed · {week.entriesDone} accounting jobs done, {week.entriesFailed} failed
        {pilot.waiting ? ` · ${pilot.waiting} waiting since ${timeAgo(pilot.oldestWaitingAt)}` : ""}
      </p>
      {pilot.topProblems.length ? (
        <p className="tf-meta">Most common failures: {pilot.topProblems.map((problem) => `${problem.title} (${problem.count})`).join(" · ")}</p>
      ) : null}
    </article>
  );
}

export default async function Page() {
  if (!await requireOperatorUser()) notFound();
  const health = await loadPilotHealth();
  return (
    <Screen title="Bridge pilots">
      {!health.configured ? (
        <p>Bridge pilot health is unavailable here. Open it on app.threadflo.in.</p>
      ) : health.pilots.length === 0 ? (
        <p>No business has paired a computer or connected accounting yet.</p>
      ) : (
        <div className="tf-stack">
          <p className="tf-meta">Worst first. Counts and statuses only; no merchant records are shown.{health.truncated ? " Job counts are capped at the latest 10,000 per kind." : ""}</p>
          {health.pilots.map((pilot) => <Pilot key={pilot.businessId} pilot={pilot} />)}
        </div>
      )}
      <Link href="/internal/ops" prefetch={false}>Reports</Link>
    </Screen>
  );
}
