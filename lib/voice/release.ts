/**
 * Voice entry (docs/voice-entry.md). THREADFLO_VOICE is read on the server only. Only the exact value "on" shows the mic
 * and opens the route; unset or blank is off, which is the default.
 */
export const voiceOn = (setting = process.env.THREADFLO_VOICE) => (setting || "").trim().toLowerCase() === "on";
