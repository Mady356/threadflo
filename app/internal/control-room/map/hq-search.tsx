"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Search } from "lucide-react";
import { atlas } from "@/lib/living-map/atlas";
import { JOURNEYS, journeyByComponent } from "@/lib/living-map/journeys";
import { searchHq, type SearchItem } from "@/lib/living-map/today";
import { goalHref } from "../goals/workspace-location";
import { detailUrl, partLabel } from "./journey-model";
import type { MapSnapshot } from "./map-model";
import { sessionHref } from "./scoped-sessions";
import styles from "./hq-search.module.css";

// Everything here is already in the page's snapshot, so a search sends nothing to the server.
function searchItems(snapshot: MapSnapshot): SearchItem[] {
  const { registry, today, work, assessments, itemGoals } = snapshot;
  const visible = new Set(registry.components.map(item => item.id));
  const name = (id: string) => journeyByComponent[id]?.name ?? atlas[id]?.name ?? id;
  return [
    ...Object.values(JOURNEYS).filter(entry => visible.has(entry.componentId)).map<SearchItem>(entry => ({
      id: "map:" + entry.id, group: "Map", title: entry.name, detail: partLabel(entry),
      more: itemGoals?.[entry.componentId]?.text ?? entry.goal ?? "", href: detailUrl(entry) })),
    ...(today?.sessions ?? []).map<SearchItem>(session => ({ id: "session:" + session.id, group: "Work", title: session.title,
      detail: "Session · " + session.status + " · " + name(session.component), href: session.href })),
    ...work.goals.map<SearchItem>(goal => ({ id: "goal:" + goal.id, group: "Work", title: goal.objective,
      detail: "Engineering goal · " + goal.status.replaceAll("_", " "), href: goalHref(goal.id) })),
    ...(today?.entries ?? []).filter(entry => ["note", "decision", "approval", "output"].includes(entry.kind) && visible.has(entry.component))
      .map<SearchItem>(entry => ({ id: "entry:" + entry.id, group: "Notes, decisions and evidence", title: entry.title,
        detail: entry.detail, href: entry.href })),
    ...Object.entries(assessments).map<SearchItem>(([id, record]) => ({ id: "rating:" + id, group: "Notes, decisions and evidence",
      title: "Approved rating " + record.assessment.score + "/5 for " + name(id), detail: "Rating · " + name(id),
      more: record.rationale + " " + record.evidence.join(" "), href: sessionHref(id, record.sessionId) + "#decision-" + record.id })),
    ...registry.findings.flatMap<SearchItem>(finding => {
      const owner = registry.components.find(item => item.findings.includes(finding.id) && journeyByComponent[item.id]);
      return owner ? [{ id: "finding:" + finding.id, group: "Notes, decisions and evidence", title: finding.id + " · " + finding.summary,
        detail: "Finding · " + finding.status.replaceAll("_", " ") + " · " + name(owner.id), href: detailUrl(journeyByComponent[owner.id]) }] : [];
    }),
  ];
}

function Panel({ snapshot, done }: { snapshot: MapSnapshot | null; done: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  // Closing the dialog while it is still in the page is what returns focus to where it was.
  const close = () => { dialog.current?.close(); done(); };
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState(0);
  const items = useMemo(() => snapshot ? searchItems(snapshot) : [], [snapshot]);
  const asked = useDeferredValue(query).trim();
  const groups = searchHq(items, asked);
  const hits = groups.flatMap(group => group.items);
  const active = Math.min(picked, hits.length - 1);
  // A modal dialog keeps focus inside it.
  useEffect(() => {
    const node = dialog.current;
    if (!node?.open) node?.showModal();
    return () => { node?.close(); };
  }, []);
  useEffect(() => { document.getElementById("hq-hit-" + active)?.scrollIntoView({ block: "nearest" }); }, [active]);
  let index = 0;
  return <dialog ref={dialog} className={styles.panel} aria-label="Search HQ"
    onCancel={event => { event.preventDefault(); close(); }} onClick={event => { if (event.target === dialog.current) close(); }}>
    <label className={styles.field}><Search size={16} aria-hidden="true" /><span>Search HQ</span>
      <input type="text" role="combobox" autoFocus autoComplete="off" spellCheck={false} placeholder="Search the map, work, notes and decisions"
        aria-expanded={hits.length > 0} aria-controls="hq-hits" aria-autocomplete="list"
        aria-activedescendant={hits.length ? "hq-hit-" + active : undefined}
        value={query} onChange={event => { setQuery(event.target.value); setPicked(0); }}
        onKeyDown={event => {
          const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
          if (step && hits.length) { event.preventDefault(); setPicked((active + step + hits.length) % hits.length); }
          if (event.key === "Enter" && hits[active]) { event.preventDefault(); close(); router.push(hits[active].href); }
        }} /></label>
    <div id="hq-hits" role="listbox" aria-label="Results" className={styles.hits}>
      {groups.map(group => <div key={group.group} role="group" aria-label={group.group}>
        <h3 aria-hidden="true">{group.group}</h3>
        {group.items.map(item => {
          const position = index++;
          return <Link key={item.id} id={"hq-hit-" + position} role="option" aria-selected={position === active} tabIndex={-1}
            href={item.href} prefetch={false} onClick={close} onMouseMove={() => setPicked(position)}>
            <strong>{item.title}</strong><small>{item.detail}</small></Link>;
        })}
      </div>)}
    </div>
    <p role="status">{!snapshot ? "Search is ready once the page has loaded." : !asked ? "Type to search what this page has loaded."
      : hits.length ? hits.length + (hits.length === 1 ? " result" : " results") : "Nothing matches “" + asked + "”."}</p>
    <footer><span><kbd>↑</kbd><kbd>↓</kbd> to move</span><span><kbd>Enter</kbd> to open</span><span><kbd>Esc</kbd> to close</span></footer>
  </dialog>;
}

export function SearchHq({ snapshot }: { snapshot: MapSnapshot | null }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const typing = target?.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target?.tagName ?? "");
      const command = (event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "k";
      if (!command && (event.key !== "/" || typing || event.metaKey || event.ctrlKey || event.altKey)) return;
      event.preventDefault();
      setOpen(true);
    }
    document.addEventListener("keydown", shortcut);
    return () => document.removeEventListener("keydown", shortcut);
  }, []);
  return <>
    <button type="button" className={styles.open} aria-haspopup="dialog" aria-keyshortcuts="/ Control+K Meta+K"
      onClick={() => setOpen(true)}><Search size={16} aria-hidden="true" /><span>Search HQ</span></button>
    {open && <Panel snapshot={snapshot} done={() => setOpen(false)} />}
  </>;
}
