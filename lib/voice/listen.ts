/**
 * Live speech to text in the browser (docs/voice-entry.md). Chrome on Android and Safari give words as they are spoken,
 * at no cost to Threadflo. Where the browser has none, the speaking screen lets the person type or use their keyboard's
 * own mic. A paid speech service can take this place later without the screen changing: it only needs to call onWords.
 */
export const VOICE_LANGUAGES = [{ code: "hi-IN", label: "Hindi" }, { code: "en-IN", label: "English" }] as const;
export type VoiceLanguage = (typeof VOICE_LANGUAGES)[number]["code"];
const LANGUAGE_KEY = "threadflo:voice:language";
export const savedLanguage = (storage: Pick<Storage, "getItem">): VoiceLanguage => { try { const saved = storage.getItem(LANGUAGE_KEY); return VOICE_LANGUAGES.find((l) => l.code === saved)?.code || "hi-IN"; } catch { return "hi-IN"; } };
export const saveLanguage = (storage: Pick<Storage, "setItem">, language: VoiceLanguage) => { try { storage.setItem(LANGUAGE_KEY, language); } catch { /* The choice is a convenience only. */ } };

type Result = { isFinal: boolean; 0: { transcript: string } };
type Recogniser = { lang: string; continuous: boolean; interimResults: boolean; start(): void; stop(): void; abort(): void; onresult: ((event: { resultIndex: number; results: ArrayLike<Result> }) => void) | null; onerror: ((event: { error: string }) => void) | null; onend: (() => void) | null };
type Host = { SpeechRecognition?: new () => Recogniser; webkitSpeechRecognition?: new () => Recogniser };
export const canListen = (host: unknown = typeof window === "undefined" ? {} : window) => Boolean((host as Host).SpeechRecognition || (host as Host).webkitSpeechRecognition);

/** Joins what was kept with what was just heard, with one space and no doubled words at the seam. */
export const joined = (kept: string, heard: string) => [kept.trim(), heard.trim()].filter(Boolean).join(" ");
export const WHY: Record<string, string> = {
  "not-allowed": "The microphone is blocked. Allow it for Threadflo in your browser settings, or type below.",
  "service-not-allowed": "The microphone is blocked. Allow it for Threadflo in your browser settings, or type below.",
  "audio-capture": "No microphone was found. Type below instead.",
  network: "Speech needs the internet. Check the connection, or type below.",
  "language-not-supported": "This language is not available on this phone. Choose another, or type below.",
};

/**
 * Starts listening. onWords gets what has been heard since start: settled words, and words still changing. The browser
 * stops by itself after a pause; onStop says so, with a reason only when something went wrong.
 */
export function listen(language: VoiceLanguage, on: { words: (settled: string, changing: string) => void; stop: (problem: string) => void }, host: unknown = window) {
  const Make = (host as Host).SpeechRecognition || (host as Host).webkitSpeechRecognition;
  if (!Make) { on.stop("Live speech is not available in this browser. Type below, or use the mic on your keyboard."); return () => undefined; }
  const recogniser = new Make(); let settled = "", problem = "", over = false;
  recogniser.lang = language; recogniser.continuous = true; recogniser.interimResults = true;
  recogniser.onresult = (event) => {
    let changing = "";
    for (let i = event.resultIndex; i < event.results.length; i++) { const result = event.results[i]; if (result.isFinal) settled = joined(settled, result[0].transcript); else changing = joined(changing, result[0].transcript); }
    on.words(settled, changing);
  };
  recogniser.onerror = (event) => { if (event.error !== "no-speech" && event.error !== "aborted") problem = WHY[event.error] || "Listening stopped. Tap the mic to try again, or type below."; };
  recogniser.onend = () => { if (over) return; over = true; on.stop(problem); };
  try { recogniser.start(); } catch { over = true; on.stop("Listening could not start. Tap the mic to try again, or type below."); }
  return () => { if (over) return; over = true; try { recogniser.stop(); } catch { /* Already stopped. */ } };
}

/** Where a spoken purchase waits between the speaking screen and the purchase screen. It never leaves this tab of the phone. */
export const voiceHandoffKey = (draftId: string) => `threadflo:voice:v1:${draftId}`;
export function takeVoiceHandoff(storage: Pick<Storage, "getItem" | "removeItem">, draftId: string): Record<string, unknown> | null {
  try {
    const raw = storage.getItem(voiceHandoffKey(draftId)); if (!raw) return null;
    storage.removeItem(voiceHandoffKey(draftId));
    const reading = JSON.parse(raw) as Record<string, unknown>;
    return reading && reading.voice === true && reading.document_reference === `voice:${draftId}` && Array.isArray(reading.line_items) ? reading : null;
  } catch { return null; }
}
