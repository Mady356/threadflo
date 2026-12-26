"use client";
import { useEffect, useRef } from "react";

/** Runs `work` every so often while `on` and the screen is being looked at, and at once when someone comes back to it. */
export function useWhileOpen(work: () => void, every: number, on: boolean) {
  const latest = useRef(work);
  useEffect(() => { latest.current = work; });
  useEffect(() => {
    if (!on) return;
    const run = () => { if (document.visibilityState === "visible") latest.current(); };
    const timer = window.setInterval(run, every);
    document.addEventListener("visibilitychange", run);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", run); };
  }, [every, on]);
}
