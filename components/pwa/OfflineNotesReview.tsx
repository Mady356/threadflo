"use client";

import Link from "next/link";
import { useState } from "react";
import { useOfflineNotes } from "@/components/pwa/useOfflineNotes";
import { useAuth } from "@/lib/auth";
import type { OfflineNote } from "@/lib/pwa-offline-notes";

const KIND_LABEL: Record<OfflineNote["kind"], string> = { sale: "Sold", purchase: "Received", other: "Note" };
const ENTER_IN: Record<OfflineNote["kind"], { href: string; label: string } | null> = {
  sale: { href: "/sales", label: "Open Sales" },
  purchase: { href: "/purchase", label: "Open Purchase" },
  other: null,
};

function when(iso: string) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
}

/** Offline notes for the signed-in business. Entering a note is always done by a person in the normal screen. */
export function OfflineNotesReview() {
  const { status, user } = useAuth();
  const business = status === "authenticated" ? user?.businessId ?? null : null;
  const { notes, remove } = useOfflineNotes(business);
  const [message, setMessage] = useState("");

  return (
    <div className="grid gap-4">
      <p className="text-sm text-muted">
        Notes written on this device while threadflo was offline. They were not posted: no stock moved and no payment was recorded.
        Enter each one in Sales or Purchase as usual, then mark it as entered. Notes stay on this device until you do.
      </p>
      <div role="status" aria-live="polite" className="text-sm text-ink">{message}</div>
      {notes.length === 0 ? (
        <p className="text-sm text-muted">No offline notes on this device.</p>
      ) : (
        <ul className="grid gap-3" aria-label="Offline notes to enter">
          {notes.map((note) => {
            const target = ENTER_IN[note.kind];
            const title = `${KIND_LABEL[note.kind]}: ${note.item || note.note}`;
            const detail = [note.quantity && `Qty ${note.quantity}`, note.amount && `₹${note.amount}`, note.party, when(note.createdAt)]
              .filter(Boolean).join(" · ");
            return (
              <li key={note.id} className="rounded-2xl bg-card p-3 ring-1 ring-border">
                <p className="font-semibold text-ink" style={{ overflowWrap: "anywhere" }}>{title}</p>
                {detail && <p className="mt-0.5 text-sm text-muted">{detail}</p>}
                {note.item && note.note && <p className="mt-1 text-sm text-ink" style={{ overflowWrap: "anywhere" }}>{note.note}</p>}
                {note.business === null && <p className="mt-1 text-xs text-muted">Written before anyone signed in on this device.</p>}
                <div className="mt-3 flex flex-wrap gap-2">
                  {target && <Link href={target.href} className="tf-button">{target.label}</Link>}
                  <button type="button" className="tf-button tf-primary" onClick={() => { remove(note.id); setMessage(`Marked as entered: ${title}`); }}>
                    Mark as entered
                  </button>
                  <button type="button" className="tf-button" onClick={() => {
                    if (!window.confirm("Discard this note? It has not been entered in threadflo.")) return;
                    remove(note.id);
                    setMessage(`Discarded: ${title}`);
                  }}>
                    Discard
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
