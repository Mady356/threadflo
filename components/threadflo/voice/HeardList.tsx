"use client";
import { useEffect, useState } from "react";
import { findCandidates, type Candidate, type HeardRow } from "@/lib/voice/heard-list";
import "./voice.css";

type Found<T> = { state: "loading" | "ready" | "failed"; found: Candidate<T>[]; query: string };
/**
 * What was heard, with the stock that matches each thing. Tapping a match adds it through the screen's own "add", with the
 * quantity that was said. Nothing is added without a tap. Figma: Proposed page, section V5 (not approved yet).
 */
export function HeardList<T>({ title, party, rows, hidden = false, search, pick, done, searchInstead, addLabel = "Add", added: addedOutside }: {
  title: string; party?: string | null; rows: HeardRow[]; hidden?: boolean;
  search: (query: string) => Promise<Candidate<T>[]>;
  /** Adds the match. Answers "added", "opened" when the screen opened its own chooser, or a sentence saying why it could not. */
  pick: (row: HeardRow, candidate: Candidate<T>) => "added" | "opened" | string;
  done: () => void; searchInstead: (words: string) => void; addLabel?: string;
  /** Lines the screen itself knows were added, by row key, when adding finishes in the screen's own chooser. */
  added?: Record<string, string>;
}) {
  const [found, setFound] = useState<Record<string, Found<T>>>({}), [addedHere, setAdded] = useState<Record<string, string>>({}), [problem, setProblem] = useState<Record<string, string>>({});
  useEffect(() => {
    let live = true;
    for (const row of rows) {
      setFound((all) => ({ ...all, [row.key]: { state: "loading", found: [], query: row.description } }));
      findCandidates(row.description, search).then((result) => { if (live) setFound((all) => ({ ...all, [row.key]: { state: "ready", ...result } })); })
        .catch(() => { if (live) setFound((all) => ({ ...all, [row.key]: { state: "failed", found: [], query: row.description } })); });
    }
    return () => { live = false; };
    // The rows are fixed for the life of one list; search is the screen's own lookup.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows]);
  const added = { ...addedHere, ...addedOutside }, count = Object.keys(added).length;
  return (
    <div className="tf-voice tf-heard" role="dialog" aria-modal="true" aria-label={title} hidden={hidden}>
      <header className="tf-voice-head">
        <button type="button" className="tf-voice-close" aria-label="Close" onClick={done}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
        <h2>{title}</h2>
      </header>
      <p className="tf-voice-hint">{party ? `Heard for ${party}. ` : ""}Tap the right item for each line. Nothing is added until you tap.</p>
      <div className="tf-heard-rows">
        {!rows.length ? <p className="tf-voice-hint">No items were heard. Close this and try again, or search instead.</p> : null}
        {rows.map((row) => { const result = found[row.key]; return (
          <section key={row.key} className="tf-heard-row" data-added={added[row.key] ? true : undefined} aria-label={row.description}>
            <h3>{row.description}<small>{row.quantity ? `${row.quantity} ${row.unit || ""}`.trim() : "how many was not heard"}{row.unclear ? " · check" : ""}</small></h3>
            {added[row.key] ? <p className="tf-heard-added" role="status">Added: {added[row.key]}</p> : !result || result.state === "loading" ? <p className="tf-voice-hint" role="status">Finding matching stock…</p>
              : result.state === "failed" ? <p className="tf-voice-problem" role="alert">Could not look this up. Search for it instead.</p>
              : !result.found.length ? <p className="tf-voice-hint">No matching stock found.</p>
              : <ul>{result.found.map((candidate) => (
                <li key={candidate.id}><button type="button" aria-label={`${addLabel} ${candidate.name}`} onClick={() => {
                  const answer = pick(row, candidate);
                  if (answer === "added") { setAdded((all) => ({ ...all, [row.key]: candidate.name })); setProblem((all) => ({ ...all, [row.key]: "" })); }
                  else if (answer !== "opened") setProblem((all) => ({ ...all, [row.key]: answer }));
                }}><strong>{candidate.name}</strong><small>{candidate.detail}</small></button></li>))}</ul>}
            {problem[row.key] ? <p className="tf-voice-problem" role="alert">{problem[row.key]}</p> : null}
            {!added[row.key] && result?.state !== "loading" ? <button type="button" className="tf-heard-search" onClick={() => searchInstead(row.description)}>Search for this instead</button> : null}
          </section>); })}
      </div>
      <footer className="tf-voice-actions">
        <button type="button" className="tf-button tf-primary tf-voice-create" onClick={done}>{count ? `Done · ${count} added` : "Done"}</button>
      </footer>
    </div>
  );
}
