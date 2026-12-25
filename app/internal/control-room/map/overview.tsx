"use client";

import Link from "next/link";
import { Glyph } from "./journey-icon";
import type { MapSnapshot } from "./map-model";
import type { Reviews } from "./github-changes";
import { WorkQueue } from "./work-queue";
import { AuditIndex } from "./audit-index";
import { HowWorkMoves, HqJobs, JobPage, MacsCard, MacsPage, macsUrl, OpenModelCard, RepoPlans, StewardChecks, WeekCard, type Queue } from "./hq-work";
import { NotifyCard } from "./hq-notify";
import { JobDrafts } from "./hq-slack-notes";
import styles from "./overview.module.css";
import work from "./hq-work.module.css";

// Today lives in today.tsx (Today v2, docs/architecture/hq-today.md).

const founderOnly = (what: string) => <p role="status">Sign in as a founder to see {what}.</p>;

export function Work({ snapshot, reviews, queue, job, macs }: { reviews: Reviews; snapshot: MapSnapshot; queue: Queue; job?: string | null; macs?: boolean }) {
  // Jobs and Macs are founder-only, like the work queue. The founder API checks again on every request.
  const founder = Boolean(snapshot.notesAllowed && snapshot.author);
  if (founder && job) return <JobPage key={job} snapshot={snapshot} goal={job} tick={snapshot} onChange={queue.reload} />;
  if (founder && macs) return <MacsPage tick={snapshot} />;
  return <div className={`${styles.surface} ${work.hq}`}>
    <div className={styles.body}>
      <header className={work.head}>
        <div><h1>Work</h1><p>HQ jobs, open reviews, sessions, notes and engineering goals.</p></div>
        {founder && <Link className={work.btn} href={macsUrl} prefetch={false}><Glyph name="monitor" />Macs</Link>}
      </header>
      {founder ? <>
        <JobDrafts snapshot={snapshot} queue={queue} />
        <HqJobs snapshot={snapshot} queue={queue} />
        <RepoPlans queue={queue} />
        <StewardChecks queue={queue} />
        <WorkQueue snapshot={snapshot} feed={reviews.feed} />
      </> : founderOnly(job || macs ? "HQ jobs and Macs" : "the work queue")}
      <AuditIndex visible={new Set(snapshot.registry.components.map(item => item.id))} />
    </div>
    {founder && <aside className={styles.rail}>
      <HowWorkMoves />
      <MacsCard queue={queue} />
      <NotifyCard queue={queue} />
      <WeekCard queue={queue} />
      <OpenModelCard queue={queue} />
    </aside>}
  </div>;
}
