"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { AuthSessionUser } from "@/lib/auth-types";
import {
  VERIFICATION_PENDING_MESSAGE,
  authCallbackUrl,
  classifySignUpResponse,
} from "@/lib/auth/onboarding";
import { googleRedirectUrl } from "@/lib/auth/google";
import { clearBrowserAuthCookies, createSupabaseBrowserClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { isTemporaryAuthError, needsOrganizationRecovery, sessionResponseKind, SIGN_OUT_SIGNAL } from "@/lib/auth/session-policy";
import { createSessionCheck } from "@/lib/auth/session-check";
import { verifyBrowserSession } from "@/lib/auth/verify-browser-session";
import { clearClientCache, purgeLegacyClientCache } from "@/lib/client-cache";

type AuthStatus = "loading" | "authenticated" | "unauthenticated" | "session_expired";

type AuthResult =
  | { ok: true; user?: AuthSessionUser | null; message?: string; pendingVerification?: boolean; needsRecovery?: boolean }
  | { ok: false; error: string; code?: "backend_not_configured" | "invalid_credentials" | "session_expired" | "email_unconfirmed" | "already_registered" | "confirmation_disabled" };

type SignUpInput = {
  fullName: string;
  businessName: string;
  email: string;
  password: string;
  /** As typed, in international form. Nobody has checked it. */
  mobile?: string;
};

type AuthContextValue = {
  status: AuthStatus;
  user: AuthSessionUser | null;
  hasAuthBackend: boolean;
  isDevelopmentFallback: boolean;
  backendConfigured: boolean;
  needsRecovery: boolean;
  signIn: (email: string, password: string) => Promise<AuthResult>;
  signUp: (input: SignUpInput) => Promise<AuthResult>;
  /** Leaves this page for Google. Returns only when that could not start. */
  signInWithGoogle: (next?: string | null) => Promise<{ error: string }>;
  resendVerification: (email: string) => Promise<AuthResult>;
  signOut: () => Promise<void>;
  refreshSession: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);
const DEV_AUTH_COOKIE = "satvaseekr_dev_auth";
const DEV_USER_KEY = "satvaseekr-dev-auth-user";

const isBrowser = () => typeof window !== "undefined";
const isDevRuntime = () => process.env.NODE_ENV !== "production";
const backendConfigured = isSupabaseConfigured();

function setDevAuthCookie(enabled: boolean) {
  if (!isBrowser()) return;
  const secure = window.location.protocol === "https:" ? "; secure" : "";
  document.cookie = enabled
    ? `${DEV_AUTH_COOKIE}=1; path=/; max-age=2592000; samesite=lax${secure}`
    : `${DEV_AUTH_COOKIE}=; path=/; max-age=0; samesite=lax${secure}`;
}

function clearLegacyWorkspaceStorage() {
  for (const name of ["localStorage", "sessionStorage"] as const) {
    try {
      const storage = window[name];
      for (const key of Object.keys(storage)) {
        if ((key.startsWith("threadflo:draft:") && !key.startsWith("threadflo:draft:v1:"))
          || key.startsWith("threadflo:setup:")
          || key.startsWith("threadflo:branch:") || key.startsWith("threadflo:active-entity:")
          || key.startsWith("satvaseekr_os_local_data")) storage.removeItem(key);
      }
    } catch { /* Storage may be disabled. */ }
  }
}

function readDevelopmentUser(): AuthSessionUser | null {
  if (!isBrowser()) return null;
  try {
    const raw = window.localStorage.getItem(DEV_USER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AuthSessionUser;
    return parsed?.email ? parsed : null;
  } catch {
    return null;
  }
}

function writeDevelopmentUser(user: AuthSessionUser | null) {
  if (!isBrowser()) return;
  try {
    if (!user) window.localStorage.removeItem(DEV_USER_KEY);
    else window.localStorage.setItem(DEV_USER_KEY, JSON.stringify(user));
  } catch { /* Storage may be disabled. */ }
}

type SessionPayload = {
  user: AuthSessionUser | null;
  needsRecovery: boolean;
  blocked?: "unverified" | "confirmation_disabled";
};

async function resendExistingSignup(email: string): Promise<AuthResult> {
  const response = await fetch("/api/auth/resend", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  });
  const payload = await response.json().catch(() => ({})) as { error?: string; status?: string };
  if (response.status === 429) {
    return { ok: false, error: payload.error || "Wait a minute before requesting another verification email." };
  }
  if (!response.ok) {
    return { ok: false, error: payload.error || "Could not resend the verification email." };
  }
  if (payload.status === "confirmed") {
    return {
      ok: false,
      error: "This email already belongs to an organization. Log in instead.",
      code: "already_registered",
    };
  }
  if (payload.status === "resent") {
    return {
      ok: true,
      pendingVerification: true,
      message: "This email is still waiting for verification. We sent another email.",
    };
  }
  return { ok: false, error: "We could not find a verification waiting for that email. Create an organization or log in." };
}

async function fetchSessionUser(): Promise<SessionPayload> {
  const response = await verifyBrowserSession(createSupabaseBrowserClient().auth, token =>
    fetch("/api/auth/me", {
      credentials: "include", cache: "no-store",
      // Verify the SDK's current token, not an older cookie from a concurrent request.
      headers: { Authorization: `Bearer ${token}` },
    }),
  );
  if (!response) return { user: null, needsRecovery: false };
  const payload = await response.json().catch(() => ({})) as {
    user?: AuthSessionUser | null;
    needsRecovery?: boolean;
    code?: string;
  };
  const kind = sessionResponseKind(response.status);
  if (kind === "expired") return { user: null, needsRecovery: false };
  if (kind === "blocked") {
    return {
      user: null,
      needsRecovery: false,
      blocked: payload.code === "confirmation_disabled" ? "confirmation_disabled" : "unverified",
    };
  }
  // An unavailable backend is not evidence that the user's session expired.
  if (kind === "unavailable") throw new Error("Session verification temporarily unavailable");
  if (!("user" in payload)) throw new Error("Invalid session verification response");
  const user = payload.user ?? null;
  return {
    user,
    needsRecovery: needsOrganizationRecovery(user, payload.needsRecovery),
  };
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>("loading");
  const [user, setUser] = useState<AuthSessionUser | null>(null);
  const [needsRecovery, setNeedsRecovery] = useState(false);
  const hasAuthBackend = backendConfigured;
  const isDevelopmentFallback = !hasAuthBackend && isDevRuntime();
  const identity = useRef<AuthSessionUser | null>(null);
  const authRevision = useRef(0);
  const signingOut = useRef(false);
  const [restoreRevision, setRestoreRevision] = useState(0);

  useEffect(() => {
    if (restoreRevision) delete document.documentElement.dataset.threadfloSessionCheck;
  }, [restoreRevision]);

  const applyUser = useCallback((nextUser: AuthSessionUser | null, nextStatus: AuthStatus = nextUser ? "authenticated" : "unauthenticated", recovery = false) => {
    const previous = identity.current;
    if (!nextUser || previous?.id !== nextUser.id || previous?.businessId !== nextUser.businessId) {
      clearClientCache();
      if (previous && nextStatus !== "loading") clearLegacyWorkspaceStorage();
    }
    if (nextStatus !== "loading") identity.current = nextUser;
    // Keep the same object when nothing changed so screens keyed on the user do not reload.
    setUser((current) => current && nextUser && JSON.stringify(current) === JSON.stringify(nextUser) ? current : nextUser);
    setNeedsRecovery(Boolean(recovery && nextUser));
    setStatus(nextStatus);
    if (nextStatus !== "loading" && document.documentElement.dataset.threadfloSessionCheck) {
      setRestoreRevision((value) => value + 1);
    }
    if (!hasAuthBackend && isDevRuntime()) {
      setDevAuthCookie(Boolean(nextUser));
      writeDevelopmentUser(nextUser);
    }
  }, [hasAuthBackend]);

  const refreshSession = useCallback(async () => {
    const revision = authRevision.current;
    try {
      if (hasAuthBackend) {
        const session = await fetchSessionUser();
        if (revision !== authRevision.current || signingOut.current) return;
        if (session.blocked) {
          applyUser(null);
          const supabase = createSupabaseBrowserClient();
          await supabase.auth.signOut().catch(() => undefined);
          return;
        }
        applyUser(session.user, session.user ? "authenticated" : "unauthenticated", session.needsRecovery);
        return;
      }
      applyUser(readDevelopmentUser());
    } catch {
      // Keep the last verified UI identity on transport/server failures.
      // All data APIs continue to authorize each request independently.
    }
  }, [applyUser, hasAuthBackend]);

  useEffect(() => {
    let mounted = true;
    let unsubscribe: (() => void) | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    purgeLegacyClientCache();

    function boot() {
      try {
        if (hasAuthBackend) {
          const supabase = createSupabaseBrowserClient();
          const check = createSessionCheck(fetchSessionUser, async sessionUser => {
            if (!mounted || signingOut.current) return;
            if (sessionUser.blocked) {
              applyUser(null);
              await supabase.auth.signOut().catch(() => undefined);
              return;
            }
            applyUser(sessionUser.user, sessionUser.user ? "authenticated" : identity.current ? "session_expired" : "unauthenticated", sessionUser.needsRecovery);
          }, () => {
            clearTimeout(retry);
            retry = setTimeout(() => check.schedule(), 5000);
          });
          const listener = supabase.auth.onAuthStateChange((event, session) => {
            if (!mounted || signingOut.current) return;
            const previous = identity.current;
            if (event === "TOKEN_REFRESHED" || (event === "SIGNED_IN" && previous?.id === session?.user?.id)) return;
            authRevision.current += 1;
            clearTimeout(retry);
            check.invalidate();
            if (event === "SIGNED_OUT") {
              applyUser(null, previous ? "session_expired" : "unauthenticated");
              return;
            }
            if (previous && session?.user.id !== previous.id) applyUser(null, "loading");
            check.schedule();
          });
          const recheck = () => {
            if (document.visibilityState === "visible" && !signingOut.current) check.schedule();
          };
          const onPageHide = (event: PageTransitionEvent) => {
            if (event.persisted && identity.current) document.documentElement.dataset.threadfloSessionCheck = "true";
          };
          const onPageShow = (event: PageTransitionEvent) => {
            if (event.persisted) recheck();
          };
          const onStorage = (event: StorageEvent) => {
            if (event.key !== SIGN_OUT_SIGNAL || signingOut.current) return;
            authRevision.current += 1;
            clearTimeout(retry);
            check.invalidate();
            applyUser(null);
          };
          const periodic = setInterval(recheck, 60_000);
          document.addEventListener("visibilitychange", recheck);
          window.addEventListener("online", recheck);
          window.addEventListener("pagehide", onPageHide);
          window.addEventListener("pageshow", onPageShow);
          window.addEventListener("storage", onStorage);
          unsubscribe = () => {
            check.dispose();
            listener.data.subscription.unsubscribe();
            clearInterval(periodic);
            document.removeEventListener("visibilitychange", recheck);
            window.removeEventListener("online", recheck);
            window.removeEventListener("pagehide", onPageHide);
            window.removeEventListener("pageshow", onPageShow);
            window.removeEventListener("storage", onStorage);
          };
          check.schedule();
          return;
        }

        if (!mounted) return;
        applyUser(readDevelopmentUser());
      } catch {
        // A cold deploy or temporary network failure is not a revoked session.
        // Retry without throwing away a previously verified identity/cookies.
        if (mounted) retry = setTimeout(() => void boot(), 5000);
      }
    }

    boot();
    return () => {
      mounted = false;
      clearTimeout(retry);
      unsubscribe?.();
    };
  }, [applyUser, hasAuthBackend]);

  const signIn = useCallback(async (email: string, password: string): Promise<AuthResult> => {
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail || !password) {
      return { ok: false, error: "Enter your email and password.", code: "invalid_credentials" };
    }

    if (hasAuthBackend) {
      try {
        const supabase = createSupabaseBrowserClient();
        const { error } = await supabase.auth.signInWithPassword({ email: normalizedEmail, password });
        if (error && /not confirmed/i.test(error.message)) {
          return {
            ok: false,
            error: "Verify your email before opening the organization.",
            code: "email_unconfirmed",
          };
        }
        if (error) {
          return { ok: false, error: error.message, code: "invalid_credentials" };
        }
        const sessionUser = await fetchSessionUser();
        if (sessionUser.blocked === "confirmation_disabled") {
          await supabase.auth.signOut().catch(() => undefined);
          applyUser(null);
          return {
            ok: false,
            error: "Email confirmation is not enabled for this project, so the organization was not created.",
            code: "confirmation_disabled",
          };
        }
        if (sessionUser.blocked === "unverified") {
          await supabase.auth.signOut().catch(() => undefined);
          applyUser(null);
          return {
            ok: false,
            error: "Verify your email before opening the organization.",
            code: "email_unconfirmed",
          };
        }
        if (!sessionUser.user) {
          return { ok: false, error: "Your password was accepted, but the sign-in session could not be restored. Reload this page and try again." };
        }
        applyUser(sessionUser.user, "authenticated", sessionUser.needsRecovery);
        return { ok: true, user: sessionUser.user, needsRecovery: sessionUser.needsRecovery };
      } catch {
        return { ok: false, error: "Authentication is temporarily unavailable. Try again after the deployment finishes." };
      }
    }

    if (!isDevRuntime()) {
      return { ok: false, error: "Authentication backend is not configured.", code: "backend_not_configured" };
    }

    if (password.length < 8) {
      return { ok: false, error: "Development login requires at least 8 password characters.", code: "invalid_credentials" };
    }

    const devUser: AuthSessionUser = {
      id: `dev-${normalizedEmail}`,
      email: normalizedEmail,
      name: normalizedEmail.split("@")[0],
      businessId: "dev-business",
      businessName: "Development Store",
      role: "owner",
      source: "development",
    };
    applyUser(devUser);
    return { ok: true, user: devUser, message: "Signed in with development-only auth." };
  }, [applyUser, hasAuthBackend]);

  const signUp = useCallback(async (input: SignUpInput): Promise<AuthResult> => {
    const email = input.email.trim().toLowerCase();
    const fullName = input.fullName.trim();
    const businessName = input.businessName.trim();
    if (!fullName || !businessName || !email || !input.password) {
      return { ok: false, error: "Complete all signup fields." };
    }
    if (input.password.length < 8) {
      return { ok: false, error: "Use at least 8 password characters." };
    }

    if (hasAuthBackend) {
      try {
        const supabase = createSupabaseBrowserClient();
        const redirectTo = authCallbackUrl(window.location.origin);
        const { data, error } = await supabase.auth.signUp({
          email,
          password: input.password,
          options: {
            emailRedirectTo: redirectTo,
            data: {
              full_name: fullName,
              business_name: businessName,
              role: "owner",
              pending_organization: true,
              ...(input.mobile ? { mobile_number: input.mobile } : {}),
            },
          },
        });
        if (data.session) await supabase.auth.signOut();
        const kind = classifySignUpResponse({
          errorMessage: error?.message,
          identities: data.user?.identities,
          hasSession: Boolean(data.session),
          emailConfirmed: Boolean(data.user?.email_confirmed_at),
        });
        if (kind === "existing") return resendExistingSignup(email);
        if (kind === "confirmation_disabled") {
          return {
            ok: false,
            error: "Email confirmation is not enabled for this project, so the organization was not created.",
            code: "confirmation_disabled",
          };
        }
        if (kind === "error") {
          return { ok: false, error: error?.message || "Could not start email verification." };
        }
        return { ok: true, pendingVerification: true, message: VERIFICATION_PENDING_MESSAGE };
      } catch {
        return { ok: false, error: "Account creation is temporarily unavailable. Try again after the deployment finishes." };
      }
    }

    if (!isDevRuntime()) {
      return { ok: false, error: "Authentication backend is not configured.", code: "backend_not_configured" };
    }

    const devUser: AuthSessionUser = {
      id: `dev-${email}`,
      email,
      name: fullName,
      businessId: `dev-${businessName.toLowerCase().replace(/\s+/g, "-")}`,
      businessName,
      role: "owner",
      source: "development",
    };
    applyUser(devUser);
    return { ok: true, user: devUser, message: "Development account created locally." };
  }, [applyUser, hasAuthBackend]);

  const signInWithGoogle = useCallback(async (next?: string | null) => {
    if (!hasAuthBackend) return { error: "Google sign-in is not available in the local preview." };
    try {
      const { error } = await createSupabaseBrowserClient().auth.signInWithOAuth({
        provider: "google",
        // People share phones in a shop: always let them pick the account.
        options: { redirectTo: googleRedirectUrl(window.location.origin, next), queryParams: { prompt: "select_account" } },
      });
      return { error: error ? "Google sign-in did not start. Try again." : "" };
    } catch {
      return { error: "Google sign-in did not start. Check your connection and try again." };
    }
  }, [hasAuthBackend]);

  const resendVerification = useCallback(async (email: string): Promise<AuthResult> => {
    const normalized = email.trim().toLowerCase();
    if (!normalized) return { ok: false, error: "Enter your email first." };
    if (!hasAuthBackend) return { ok: false, error: "Password recovery is not available in the local preview.", code: "backend_not_configured" };
    try {
      return await resendExistingSignup(normalized);
    } catch {
      return { ok: false, error: "Could not resend the verification email." };
    }
  }, [hasAuthBackend]);

  const signOut = useCallback(async () => {
    if (signingOut.current) return;
    signingOut.current = true;
    authRevision.current += 1;

    // Keep the route guard from navigating before the session is removed.
    applyUser(null, "loading");
    try {
      if (hasAuthBackend && navigator.onLine) {
        await createSupabaseBrowserClient().auth.signOut();
      }
    } catch {
      // Local sign-out still completes when the auth server is unavailable.
    } finally {
      if (hasAuthBackend) clearBrowserAuthCookies();
      clearLegacyWorkspaceStorage();
      writeDevelopmentUser(null);
      setDevAuthCookie(false);
      try { localStorage.setItem(SIGN_OUT_SIGNAL, crypto.randomUUID()); } catch { /* The SDK also broadcasts sign-out. */ }
      signingOut.current = false;
      applyUser(null);
    }
  }, [applyUser, hasAuthBackend]);

  const value = useMemo<AuthContextValue>(() => ({
    status,
    user,
    needsRecovery,
    hasAuthBackend,
    isDevelopmentFallback,
    backendConfigured,
    signIn,
    signUp,
    signInWithGoogle,
    resendVerification,
    signOut,
    refreshSession,
  }), [hasAuthBackend, isDevelopmentFallback, needsRecovery, refreshSession, resendVerification, signIn, signInWithGoogle, signOut, signUp, status, user]);

  return <AuthContext.Provider value={value}>
    <p className="tf-session-recheck" role="status">Checking your session. Reconnect if you are offline.</p>
    {children}
  </AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider");
  return value;
}

// Re-export role helpers for client components that need module checks.
export { canAccessModule } from "@/lib/auth-access";
export type { AppRole, AppModule, AuthSessionUser } from "@/lib/auth-types";
