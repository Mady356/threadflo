/** "2026-11-30" becomes "30 Nov". A calendar date, so no timezone can move it. */
export const shortDate = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
