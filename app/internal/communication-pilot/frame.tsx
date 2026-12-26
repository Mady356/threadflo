"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { attentionCount, logisticsCount, salesCount } from "@/lib/living-map/hq-today";
import { manifestoFor } from "@/lib/living-map/manifesto";
import { useWaitingBadge } from "../control-room/map/hq-notify";
import { useWorkerQueue } from "../control-room/map/hq-work";
import { JourneyShell } from "../control-room/map/journey-map";
import { journeyState } from "../control-room/map/journey-model";
import type { MapSnapshot } from "../control-room/map/map-model";
import workspace from "../control-room/map/workspace.module.css";

const selection = journeyState(null, null);

/** HQ's own header around the page, with the same founders, search and counts as the rest of HQ. The page belongs to Sales. Reads only; the page works without it. */
export function HqFrame({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [snapshot, setSnapshot] = useState<MapSnapshot | null>(null);
  const [tick, setTick] = useState(0);
  const queue = useWorkerQueue(true, null, tick);
  const waiting = queue.status === "ready" && queue.data ? attentionCount(queue.data, id => manifestoFor(id)?.revision) : 0;
  useWaitingBadge(waiting);
  useEffect(() => {
    const request = new AbortController();
    fetch("/api/internal/living-map/workspace", { cache: "no-store", signal: request.signal })
      .then(async response => { if (response.ok) setSnapshot(await response.json()); }).catch(() => undefined);
    return () => request.abort();
  }, []);
  // The Mac reports in once a minute; so does this page, while someone is looking at it.
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === "visible") { router.refresh(); setTick(value => value + 1); } };
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", refresh); };
  }, [router]);
  return <main className={workspace.workspace}>
    <JourneyShell selection={selection} place="sales" waiting={waiting} sales={queue.status === "ready" && queue.data ? salesCount(queue.data) : 0}
      logistics={queue.status === "ready" && queue.data ? logisticsCount(queue.data) : 0} fixture={snapshot?.designFixture} snapshot={snapshot}>{children}</JourneyShell>
  </main>;
}
