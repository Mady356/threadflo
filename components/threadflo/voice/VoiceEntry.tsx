"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { canListen, joined, listen, saveLanguage, savedLanguage, VOICE_LANGUAGES, type VoiceLanguage } from "@/lib/voice/listen";
import { MAX_WORDS, type Heard, type PurchaseReading, type VoiceForm } from "@/lib/voice/understand";
import { Mic } from "lucide-react";
import "./voice.css";

export type VoiceDraft = { form: VoiceForm; heard: Heard; summary: string; reading: PurchaseReading | null };
const ASK: Record<VoiceForm, { title: string; hint: string }> = {
  pe: { title: "Speak a purchase", hint: "Say the supplier, then each item with how many and the rate. For example: “Sharma Textiles, 20 cotton kurta at 450, 10 dupatta at 120.”" },
  ji: { title: "Speak a job issue", hint: "Say the karigar, then what you are giving and how many. For example: “Salim bhai, 15 metres blue georgette for stitching.”" },
  si: { title: "Speak a sale", hint: "Say each piece and how many. For example: “Two red cotton kurta and one dupatta.”" },
};

/**
 * The speaking screen. Words appear as they are spoken and can be corrected by typing. "Create draft" sends the words to
 * /api/voice/draft and hands the answer to the tab it was opened from; nothing is saved here. "Search instead" puts the
 * words in the search bar. Closing throws the words away.
 */
export function VoiceEntry({ form, draftId, onClose, onDraft, onSearch }: { form: VoiceForm; draftId: string; onClose: () => void; onDraft: (draft: VoiceDraft) => void; onSearch?: (words: string) => void }) {
  const [words, setWords] = useState(""), [changing, setChanging] = useState(""), [listening, setListening] = useState(false), [problem, setProblem] = useState(""), [busy, setBusy] = useState(false);
  const [language, setLanguage] = useState<VoiceLanguage>("hi-IN"), [live] = useState(() => canListen());
  const stop = useRef<() => void>(() => undefined), kept = useRef(""), box = useRef<HTMLTextAreaElement>(null);
  const start = useCallback((lang: VoiceLanguage) => {
    stop.current(); setProblem(""); setChanging(""); const before = kept.current; setListening(true);
    stop.current = listen(lang, {
      words: (settled, moving) => { kept.current = joined(before, settled).slice(0, MAX_WORDS); setWords(kept.current); setChanging(moving); },
      stop: (why) => { setListening(false); setChanging(""); if (why) setProblem(why); },
    });
  }, []);
  useEffect(() => { const lang = savedLanguage(localStorage); setLanguage(lang); if (live) start(lang); else box.current?.focus(); return () => stop.current(); }, [live, start]);
  useEffect(() => { const key = (event: KeyboardEvent) => { if (event.key === "Escape" && !busy) onClose(); }; window.addEventListener("keydown", key); return () => window.removeEventListener("keydown", key); }, [busy, onClose]);
  const choose = (lang: VoiceLanguage) => { setLanguage(lang); saveLanguage(localStorage, lang); if (listening) start(lang); };
  const said = joined(words, changing).trim();
  async function create() {
    if (!said || busy) return;
    stop.current(); setListening(false); setBusy(true); setProblem("");
    try {
      const response = await fetch("/api/voice/draft", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ form, words: said.slice(0, MAX_WORDS), draft: draftId }), signal: AbortSignal.timeout(60_000) });
      const body = await response.json().catch(() => null) as (VoiceDraft & { error?: string }) | null;
      if (!response.ok || !body?.heard) throw new Error(body?.error || "Could not make a draft from that just now. Try again, or enter it by hand.");
      onDraft(body);
    } catch (e) { setProblem(e instanceof Error && !/abort|timed out|fetch/i.test(e.message) ? e.message : "Could not reach Threadflo. Your words are still here. Try again."); setBusy(false); }
  }
  return (
    <div className="tf-voice" role="dialog" aria-modal="true" aria-label={ASK[form].title}>
      <header className="tf-voice-head">
        <button type="button" className="tf-voice-close" aria-label="Close without saving" disabled={busy} onClick={onClose}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
        <h2>{ASK[form].title}</h2>
        <div className="tf-voice-language" role="group" aria-label="Language you are speaking">
          {VOICE_LANGUAGES.map((l) => <button key={l.code} type="button" aria-pressed={language === l.code} disabled={busy} onClick={() => choose(l.code)}>{l.label}</button>)}
        </div>
      </header>
      <div className="tf-voice-body">
        <textarea ref={box} className="tf-voice-words" aria-label="What you said" placeholder={live ? "Listening…" : "Type what to record"} value={listening ? said : words} readOnly={listening || busy} maxLength={MAX_WORDS}
          onChange={(event) => { kept.current = event.target.value; setWords(event.target.value); }} />
        {!said ? <p className="tf-voice-hint">{ASK[form].hint}</p> : null}
        {problem ? <p className="tf-voice-problem" role="alert">{problem}</p> : null}
        {!live && !problem ? <p className="tf-voice-hint">Live speech is not available in this browser. Type here, or use the mic on your keyboard.</p> : null}
      </div>
      <div className="tf-voice-mic">
        {live ? <button type="button" className="tf-voice-mic-button" data-listening={listening || undefined} aria-pressed={listening} aria-label={listening ? "Pause listening" : "Start listening"} disabled={busy} onClick={() => { if (listening) { stop.current(); setListening(false); setChanging(""); } else start(language); }}><Mic size={30} strokeWidth={1.7} aria-hidden="true" /></button> : null}
        <p role="status">{busy ? "Making the draft…" : listening ? "Listening. Tap the mic to pause." : live ? (said ? "Paused. You can correct the words above." : "Tap the mic and speak.") : ""}</p>
      </div>
      <footer className="tf-voice-actions">
        <button type="button" className="tf-button tf-primary tf-voice-create" disabled={!said || busy} onClick={create}>{busy ? "Making the draft…" : "Create draft"}</button>
        {onSearch ? <button type="button" className="tf-button tf-voice-search" disabled={!said || busy} onClick={() => { stop.current(); onSearch(said); }}>Search instead</button> : null}
        <small>Nothing is saved until you check the draft.</small>
      </footer>
    </div>
  );
}
