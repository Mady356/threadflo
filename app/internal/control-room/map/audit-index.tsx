"use client";

import { useState } from "react";
import { auditRows } from "@/lib/living-map/map-audit";
import { mapHref } from "@/lib/living-map/component-workspace";
import styles from "./audit-index.module.css";

export function AuditIndex({ visible, preview = false }: { visible: ReadonlySet<string>; preview?: boolean }) {
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState("");
  const [type, setType] = useState("");
  const [all, setAll] = useState(false);
  const rows = auditRows(visible);
  if (!rows.length) return null;
  const groups = Array.from(new Set(rows.map(row => row.audit.group))).sort();
  const term = query.trim().toLowerCase();
  const filtered = rows.filter(({ id, name, audit }) =>
    (!group || audit.group === group) && (!type || audit.kind === type)
    && [id, name, audit.headline, audit.group, audit.gap, audit.observed, audit.action, audit.requirement]
      .some(text => text.toLowerCase().includes(term)));
  const expanded = all || Boolean(term || type || group);
  const items = expanded ? filtered : rows.filter(row => row.rank >= 0);
  const shown = expanded || items.length ? items : rows.slice(0, 6);
  function reset() { setGroup(""); setType(""); setQuery(""); setAll(false); }

  return <section aria-label="Architecture review" className={styles.index}>
    <header><h2>Architecture review</h2><span>12 Dec 2026</span></header>
    <p>Open a component to see what worked, what needs checking and a proposed task. Reference reviews use the existing register.</p>
    <div className={styles.filters}>
      <input type="search" aria-label="Search audits" placeholder="Search by task, evidence or gap" value={query}
        onChange={event => setQuery(event.target.value)} />
      <select aria-label="Review area" value={group} onChange={event => setGroup(event.target.value)}>
        <option value="">All areas</option>
        {groups.map(label => <option key={label}>{label}</option>)}
      </select>
      <select aria-label="Review type" value={type} onChange={event => setType(event.target.value)}>
        <option value="">All types</option>
        <option value="Journey">Journeys</option>
        <option value="Reference">References</option>
        <option value="Decision">Decisions</option>
      </select>
    </div>
    <div className={styles.count}>
      <span role="status">{expanded ? "Results" : items.length ? "Review first" : "Components"} · {shown.length} of {rows.length}</span>
      {expanded ? <button type="button" onClick={reset}>Reset</button>
        : <button type="button" onClick={() => setAll(true)}>Show all {rows.length}</button>}
    </div>
    {!shown.length && <p>No matches. Try a different area or clear the filters.</p>}
    {shown.map(({ id, name, audit }) => {
      const href = mapHref(id) + "&explore=1" + (audit.kind === "Journey" ? "" : "&catalog=1");
      return <a className={styles.link} key={id} data-review-link={id}
        href={preview ? "#" + href.split("?")[1] : href}>
        <span><small>{audit.group} · {audit.kind === "Journey" ? name : audit.kind === "Reference" ? "Reference" : "Owner decision"}</small>
          <strong>{audit.headline}</strong></span><span aria-hidden="true">›</span>
      </a>;
    })}
  </section>;
}
