"use client";
import { useRef, useState } from "react";
import { heardRows, type Candidate, type HeardRow } from "@/lib/voice/heard-list";
import type { Heard, VoiceForm } from "@/lib/voice/understand";
import { HeardList } from "./HeardList";
import { VoiceStrip } from "./VoiceStrip";

/**
 * The listening strip for screens where a line must point to real stock: Sell and Job Issue (Figma: Proposed page, V7).
 * Each thing heard waits as a yellow row above the strip. Tapping a row shows the matching stock, and the person picks one.
 * Nothing is added by speaking. A row that was added stays added when more is said.
 */
export function VoiceTray<T>({ form, label, hidden = false, search, pick, added: addedOutside, searchInstead, addLabel }: {
  form: VoiceForm; label: string; hidden?: boolean;
  search: (query: string) => Promise<Candidate<T>[]>;
  pick: (row: HeardRow, candidate: Candidate<T>) => "added" | "opened" | string;
  /** Rows the screen itself knows were added, by row key, when adding finishes in the screen's own chooser. */
  added?: Record<string, string>;
  searchInstead: (words: string) => void; addLabel?: string;
}) {
  const [rows, setRows] = useState<HeardRow[]>([]), [party, setParty] = useState<string | null>(null), [open, setOpen] = useState<HeardRow | null>(null), [addedHere, setAdded] = useState<Record<string, string>>({}), session = useRef("");
  if (!session.current) session.current = crypto.randomUUID();
  const added = { ...addedHere, ...addedOutside };
  async function heard(words: string) {
    const response = await fetch("/api/voice/draft", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ form, words, draft: session.current }), signal: AbortSignal.timeout(45_000) });
    const body = await response.json().catch(() => null) as { heard?: Heard; error?: string } | null;
    if (!response.ok || !body?.heard) throw new Error(body?.error || "Could not read that just now. Your words are kept; pause and speak again.");
    const next = heardRows(body.heard.items); setRows(next); setParty(body.heard.party_name);
    const waiting = next.filter((row) => !added[row.key]).length;
    return next.length ? `${waiting} to choose` : "No items heard yet";
  }
  return (
    <>
      {!hidden ? <VoiceStrip label={label} autoStart onPause={heard}>
        {rows.length ? <div className="tf-voice-waiting" aria-label="Heard items">
          {rows.map((row) => <button key={row.key} type="button" data-added={added[row.key] ? true : undefined} disabled={Boolean(added[row.key])} onClick={() => setOpen(row)}>
            {row.description}{row.quantity ? ` · ${row.quantity} ${row.unit || ""}`.trimEnd() : ""}
            <small>{added[row.key] ? `Added: ${added[row.key]}` : "Heard · tap to choose the stock"}</small>
          </button>)}
        </div> : null}
      </VoiceStrip> : null}
      {open ? <HeardList<T> title="Choose the stock" party={party} rows={[open]} hidden={hidden} addLabel={addLabel} search={search} added={added[open.key] ? { [open.key]: added[open.key] } : undefined}
        pick={(row, candidate) => { const answer = pick(row, candidate); if (answer === "added") { setAdded((all) => ({ ...all, [row.key]: candidate.name })); setOpen(null); } return answer; }}
        done={() => setOpen(null)} searchInstead={(words) => { setOpen(null); searchInstead(words); }} /> : null}
    </>
  );
}
