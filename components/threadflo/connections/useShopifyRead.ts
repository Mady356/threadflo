"use client";
import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Reads the connected shop again, or its orders alone, which is quicker. Only an owner or admin can. It can take minutes, so this
 * screen may be gone or the phone's connection lost before the answer: that is never reported as a failed read.
 */
export function useShopifyRead(after: () => void, only?: "orders") {
  const [reading, setReading] = useState(false), [readError, setReadError] = useState("");
  const alive = useRef(true), lock = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const read = useCallback(async () => {
    if (lock.current) return;
    lock.current = true;
    setReading(true); setReadError("");
    try {
      const response = await fetch("/api/integrations/shopify/read" + (only ? "?only=" + only : ""), { method: "POST" });
      if (!response.ok) { const body = await response.json().catch(() => null); if (alive.current) setReadError(body?.error || "Shopify could not be read. Try again."); }
    } catch { if (alive.current) setReadError("The connection was lost. The update may still be finishing."); }
    lock.current = false;
    if (alive.current) { setReading(false); after(); }
  }, [after, only]);
  return { read, reading, readError };
}
