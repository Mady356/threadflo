"use client";

import Link from "next/link";
import { connectionGroups, type ConnectionRow } from "@/lib/living-map/hq-connections";
import { connectionGuides } from "@/lib/living-map/hq-connection-guides";
import { Guide } from "./guide";
import { ConnectedChats } from "./hq-chat";
import { NotifyCard } from "./hq-notify";
import { Tag, type Queue } from "./hq-work";
import { Glyph } from "./journey-icon";
import type { MapSnapshot } from "./map-model";
import base from "./overview.module.css";
import work from "./hq-work.module.css";
import styles from "./connect.module.css";

function Row({ row }: { row: ConnectionRow }) {
  return <li data-connection={row.id}>
    <Glyph name={row.icon} />
    <div><strong>{row.name}</strong><small>{row.does}</small>
      {row.details.map(detail => <small key={detail.text} data-warn={detail.warn || undefined} className={styles.detail}>{detail.text}</small>)}</div>
    <Tag tone={row.tone}>{row.status}</Tag>
    {row.action && (row.action.external
      ? <a className={work.btn} href={row.action.href} target="_blank" rel="noreferrer">{row.action.label} ↗</a>
      : <Link className={work.btn} href={row.action.href} prefetch={false} aria-label={row.action.label + " " + row.name}>{row.action.label}</Link>)}
    {connectionGuides[row.id] && <Guide name={row.name} guide={connectionGuides[row.id]} />}
  </li>;
}

/** Connections (Figma page 13, frame 108): one place for everything HQ is connected to. See docs/architecture/hq-connections.md. */
export function Connect({ snapshot, queue }: { snapshot: MapSnapshot; queue: Queue }) {
  const founder = Boolean(snapshot.notesAllowed && snapshot.author);
  return <div className={`${base.surface} ${work.hq}`}>
    <div className={base.body}>
      <header className={work.head}><div><h1>Connections</h1><p>What HQ is connected to, what each one may do, and how to connect it.</p></div></header>
      {!founder ? <p role="status">Sign in as a founder to see connections.</p>
        : queue.status === "loading" ? <p role="status">Checking connections…</p>
        : !queue.data ? <div className={work.calm} role="status"><strong>{queue.status === "unset" ? "Connections aren’t available on this HQ." : "Connections couldn’t be checked."}</strong>
          <p>{queue.status === "unset" ? "They run on the hosted HQ, with its database." : "Nothing was changed."}</p>
          {queue.status === "failed" && <button type="button" className={work.btn} onClick={queue.reload}>Try again</button>}</div>
        : connectionGroups(queue.data).map(group => <section key={group.title} className={base.section} aria-label={group.title}>
          <h2>{group.title}{group.note && <small>{group.note}</small>}</h2>
          <ul className={styles.rows}>{group.rows.map(row => <Row key={row.id} row={row} />)}</ul>
        </section>)}
    </div>
    {founder && <aside className={base.rail}>
      <ConnectedChats tick={snapshot} />
      <NotifyCard queue={queue} />
    </aside>}
  </div>;
}
