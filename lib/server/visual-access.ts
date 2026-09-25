export const VISUAL_BUSINESS_COOKIE = "threadflo_visual_business";
export const VISION_LAB_BUSINESS = "vision-lab";
const BUSINESS_ID = /^[A-Za-z0-9_-]{1,80}$/;

export function isBusinessId(value: string | null | undefined): value is string {
  return Boolean(value && BUSINESS_ID.test(value));
}

export function canRead(sessionBusiness: string | null, resourceBusiness: string) {
  return Boolean(sessionBusiness) && sessionBusiness === resourceBusiness;
}

export function canReadJob(sessionBusiness: string | null, jobBusiness: string) {
  if (sessionBusiness) return sessionBusiness === jobBusiness;
  return jobBusiness === VISION_LAB_BUSINESS;
}

export function bindBusiness(requested: string | null | undefined, mode: "development" | "supabase", profileBusiness: string | null) {
  if (mode === "supabase") {
    if (!profileBusiness || (requested && requested !== profileBusiness)) return null;
    return profileBusiness;
  }
  if (!isBusinessId(requested || null)) return null;
  return requested || null;
}
