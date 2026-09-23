/** Browser-safe environment label (NEXT_PUBLIC only). */
export function getAppEnvironmentLabel() {
  const raw = (process.env.NEXT_PUBLIC_SATVASEEKR_APP_ENV || "").trim().toLowerCase();
  if (raw === "demo") return "Demo";
  if (raw === "staging") return "Staging";
  if (raw === "production") return "Production";
  return "Development";
}

export function getClientAppEnvironment() {
  const raw = (process.env.NEXT_PUBLIC_SATVASEEKR_APP_ENV || "").trim().toLowerCase();
  if (raw === "production" || raw === "demo" || raw === "staging" || raw === "development") return raw;
  return "development";
}
