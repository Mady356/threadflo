"use client";

import { useCallback, useEffect, useState } from "react";
import {
  OFFLINE_NOTES_CHANGED, OFFLINE_NOTES_KEY, notesForBusiness, readNotes, rememberBusiness, removeNote, writeNotes,
  type OfflineNote,
} from "@/lib/pwa-offline-notes";

/**
 * Offline notes on this device that the signed-in business should see.
 * Also records the business id on the device so the offline page can tag new notes.
 */
export function useOfflineNotes(business: string | null | undefined) {
  const [notes, setNotes] = useState<OfflineNote[]>([]);

  useEffect(() => {
    rememberBusiness(business);
    const load = () => setNotes(notesForBusiness(readNotes(), business));
    const onStorage = (event: StorageEvent) => { if (event.key === null || event.key === OFFLINE_NOTES_KEY) load(); };
    load();
    window.addEventListener(OFFLINE_NOTES_CHANGED, load);
    window.addEventListener("storage", onStorage);
    window.addEventListener("online", load);
    window.addEventListener("focus", load);
    return () => {
      window.removeEventListener(OFFLINE_NOTES_CHANGED, load);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("online", load);
      window.removeEventListener("focus", load);
    };
  }, [business]);

  /** Removes a note from this device (after it was entered, or when it is not needed). */
  const remove = useCallback((id: string) => {
    writeNotes(removeNote(readNotes(), id));
  }, []);

  return { notes, remove };
}
