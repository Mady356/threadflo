/** Experimental intelligence is off for ordinary production users unless explicitly enabled. */
export function experimentalIntelligenceDecision(explicit: string | undefined, appEnv: string) {
  const value = (explicit || "").trim().toLowerCase();
  if (value === "1" || value === "true") return true;
  if (value === "0" || value === "false") return false;
  return appEnv === "staging" || appEnv === "development";
}

export function showExperimentalIntelligenceLink() {
  return experimentalIntelligenceDecision(
    process.env.NEXT_PUBLIC_THREADFLO_EXPERIMENTAL_INTELLIGENCE,
    process.env.NEXT_PUBLIC_SATVASEEKR_APP_ENV || "",
  );
}
