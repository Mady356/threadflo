/**
 * Sign-in with Google, and staff joining with it (Maadhavan, 26 Dec 2026).
 * NEXT_PUBLIC_THREADFLO_GOOGLE_SIGN_IN is read when the app is built:
 *   1               on
 *   anything else   off, and sign-in, sign-up and Team behave as they did before
 * Turn it on only after Google is enabled in Supabase Auth and
 * 20261226040000_google_staff_invitations.sql is applied. See docs/AUTH_PRODUCTION.md.
 */
import { AUTH_CALLBACK_PATH, isJoinPath } from "@/lib/auth/onboarding";

export const googleSignInOn = (setting = process.env.NEXT_PUBLIC_THREADFLO_GOOGLE_SIGN_IN) => setting === "1";

/** Where Google returns to. Only an invitation is carried through; everything else opens the app's home. */
export function googleRedirectUrl(origin: string, next?: string | null) {
  const url = new URL(AUTH_CALLBACK_PATH, origin);
  if (isJoinPath(next)) url.searchParams.set("next", next);
  return url.toString();
}

/** Google refuses to sign people in inside a browser built into another app. An installed threadflo is not one. */
export function insideAnotherApp(agent: string, standalone = false) {
  if (standalone) return false;
  return /; wv\)|\bFBA[NV]\b|Instagram/.test(agent) || /(iPhone|iPad|iPod).*AppleWebKit(?!.*Safari)/.test(agent);
}

/** Android can hand a page from another app's browser to Chrome. An iPhone cannot, so there it is blank. */
export function openInChrome(href: string, agent: string) {
  if (!/Android/.test(agent) || !/^https:\/\//.test(href)) return "";
  return `intent://${href.slice("https://".length).split("#")[0]}#Intent;scheme=https;package=com.android.chrome;end`;
}
