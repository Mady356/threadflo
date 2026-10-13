/** Explicit opt-in AND named internal users; never a public operational UI. */
export function canUseBridgePreview(userId: string) {
  return (
    process.env.THREADFLO_BRIDGE_PREVIEW_ENABLED === "true" &&
    (process.env.THREADFLO_BRIDGE_PREVIEW_USER_IDS || "")
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean)
      .includes(userId)
  );
}
