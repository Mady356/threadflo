import manifest from "@/public/manifest.json";

export const releaseId = process.env.THREADFLO_PWA_BUILD_ID ?? "development";

const appEnvironment = process.env.NEXT_PUBLIC_SATVASEEKR_APP_ENV?.trim().toLowerCase();
export const pwaEnvironment = appEnvironment === "staging" || process.env.VERCEL_ENV === "preview"
  ? "staging"
  : appEnvironment === "production" || process.env.VERCEL_ENV === "production"
    ? "production"
    : "local";
export const appLabel = pwaEnvironment === "production" ? manifest.name
  : pwaEnvironment === "staging" ? "threadflo staging" : "threadflo local";
export const appDescription = manifest.description;
