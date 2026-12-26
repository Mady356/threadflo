"use client";
import "@/components/picks/picks.css";
/** Our side is down. The link still works, so say to come back rather than that it has closed. */
export default function PicksError({ reset }: { reset: () => void }) {
  return <main className="pp"><div className="pp-closed"><h1>This page did not open</h1><p>Check your internet and try again.</p><button type="button" className="pp-button" onClick={reset}>Try again</button></div></main>;
}
