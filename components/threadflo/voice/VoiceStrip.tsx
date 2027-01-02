"use client";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Mic } from "lucide-react";
import { canListen, joined, listen, spokenLanguage } from "@/lib/voice/listen";
import { MAX_WORDS } from "@/lib/voice/understand";
import "./voice.css";

/** How long after the last settled word the form is filled. Long enough not to cut a sentence, short enough to feel live. */
const PAUSE_MS = 1200;
/**
 * The listening strip: the one new thing on a form that can be spoken into (Figma: Proposed page, section V7). It sits just
 * above the form's own buttons, shows the last words heard, and after each pause hands everything said so far to the form
 * through onPause. The form fills itself; the strip saves nothing. Tapping the mic pauses and resumes.
 */
export function VoiceStrip({ label, autoStart = false, onPause, children }: { label: string; autoStart?: boolean; /** Rows that wait just above the strip, such as heard items to tap. */ children?: ReactNode; /** Everything said so far. Answers with one short line to show, or throws with a sentence to show. */ onPause: (words: string) => Promise<string> }) {
  const [live] = useState(() => canListen()), [listening, setListening] = useState(false), [words, setWords] = useState(""), [changing, setChanging] = useState(""), [note, setNote] = useState(""), [problem, setProblem] = useState(""), [filling, setFilling] = useState(false), [typing, setTyping] = useState("");
  const stop = useRef<() => void>(() => undefined), kept = useRef(""), sent = useRef(""), run = useRef(0), timer = useRef<ReturnType<typeof setTimeout>>(), fill = useRef(onPause), bottom = useRef<HTMLDivElement>(null);
  fill.current = onPause;
  const send = useCallback(async () => {
    const all = kept.current.trim(); if (!all || all === sent.current) return;
    sent.current = all; const mine = ++run.current; setFilling(true); setProblem("");
    try { const said = await fill.current(all); if (mine === run.current) setNote(said); }
    catch (e) { if (mine === run.current) { sent.current = ""; setProblem(e instanceof Error && e.message ? e.message : "Could not fill the form just now. Your words are kept; pause and speak again."); } }
    finally { if (mine === run.current) setFilling(false); }
  }, []);
  const heard = useCallback((all: string) => { kept.current = all.slice(0, MAX_WORDS); setWords(kept.current); clearTimeout(timer.current); timer.current = setTimeout(() => void send(), PAUSE_MS); }, [send]);
  const start = useCallback(() => {
    stop.current(); setProblem(""); setChanging(""); const before = kept.current; setListening(true);
    stop.current = listen(spokenLanguage(), {
      words: (settled, moving) => { setChanging(moving); const all = joined(before, settled); if (all !== kept.current) heard(all); },
      // The browser stops by itself after a silence. What was said is sent at once, and the mic waits for a tap.
      stop: (why) => { setListening(false); setChanging(""); if (why) setProblem(why); clearTimeout(timer.current); void send(); },
    });
  }, [heard, send]);
  useEffect(() => { if (autoStart && live) start(); return () => { stop.current(); clearTimeout(timer.current); }; }, [autoStart, live, start]);
  // The strip rides just above the form's own buttons, whichever screen of the form is showing.
  useEffect(() => {
    const place = () => {
      // The lowest bars on the screen: the form's own buttons, or the tab bar where a screen has no buttons.
      const tops = [...document.querySelectorAll<HTMLElement>(".tf-primary-action-bar, .tf-tabbar")].map((bar) => bar.getBoundingClientRect()).filter((box) => box.height > 0 && box.top > window.innerHeight / 2).map((box) => box.top);
      if (bottom.current) bottom.current.style.bottom = `${tops.length ? Math.max(0, window.innerHeight - Math.min(...tops)) : 0}px`;
    };
    place(); const id = setInterval(place, 400); window.addEventListener("resize", place); return () => { clearInterval(id); window.removeEventListener("resize", place); };
  }, []);
  const last = joined(words, changing).split(" ").slice(-6).join(" ");
  const status = problem ? "" : filling ? "Filling the form…" : listening ? "Listening · tap to pause" : live ? (words ? "Paused · tap the mic to go on" : "Tap the mic and speak") : "Type what to record, then press Fill";
  return (
    <div ref={bottom} className="tf-voice-dock">
    {children}
    <div className="tf-voice-strip" role="region" aria-label={label} data-listening={listening || undefined}>
      {live ? <button type="button" className="tf-voice-strip-mic" aria-pressed={listening} aria-label={listening ? "Pause listening" : "Start listening"} onClick={() => { if (listening) { stop.current(); setListening(false); setChanging(""); clearTimeout(timer.current); void send(); } else start(); }}><Mic size={22} strokeWidth={1.7} aria-hidden="true" /></button> : null}
      <div className="tf-voice-strip-text">
        {problem ? <small role="alert" className="tf-voice-strip-problem">{problem}</small> : <small role="status">{status}{note && !filling ? ` · ${note}` : ""}</small>}
        {live ? <p aria-label="Last words heard">{last || "…"}</p>
          : <form onSubmit={(event) => { event.preventDefault(); const all = joined(kept.current, typing); if (!typing.trim()) return; setTyping(""); kept.current = all.slice(0, MAX_WORDS); setWords(kept.current); void send(); }}>
              <input aria-label="Type what to record" placeholder="Live speech is not available here. Type instead." value={typing} maxLength={MAX_WORDS} onChange={(event) => setTyping(event.target.value)} />
              <button type="submit" disabled={!typing.trim() || filling}>Fill</button>
            </form>}
      </div>
    </div>
    </div>
  );
}
