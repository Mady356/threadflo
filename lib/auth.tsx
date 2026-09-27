"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { AuthSessionUser } from "@/lib/auth-types";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/config";

type AuthStatus = "loading" | "authenticated" | "unauthenticated" | "session_expired";

type AuthResult =
  | { ok: true; user?: AuthSessionUser | null; message?: string }
  | { ok: false; error: string; code?: "backend_not_configured" | "invalid_credentials" | "session_expired" };

type SignUpInput = {
  fullName: string;
  businessName: string;
  email: string;
  password: string;
};

type AuthContextValue = {
  status: AuthStatus;
  user: AuthSessionUser | null;
  hasAuthBackend: boolean;
  isDevelopmentFallback: boolean;
  backendConfigured: boolean;
  signIn: (email: string, password: string) => Promise<AuthResult>;
  signUp: (input: SignUpInput) => Promise<AuthResult>;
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

function clearPwaCaches() {
  if (!isBrowser() || !("serviceWorker" in navigator)) return;
  navigator.serviceWorker.ready
    .then((registration) => registration.active?.postMessage({ type: "CLEAR_PRIVATE_CACHE" }))
    .catch(() => undefined);
  if ("caches" in window) {
    caches.keys().then((keys) => Promise.all(keys.map((key) => caches.delete(key)))).catch(() => undefined);
  }
}

export function clearAccountWorkspace() {
  if (!isBrowser()) return;
  for (const storage of [window.localStorage, window.sessionStorage]) {
    for (const key of Object.keys(storage)) {
      if (key.startsWith("threadflo:draft:") || key.startsWith("threadflo:setup:") || key.startsWith("threadflo:branch:") || key.startsWith("satvaseekr_os_local_data")) storage.removeItem(key);
    }
  }
  clearPwaCaches();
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
  if (!user) window.localStorage.removeItem(DEV_USER_KEY);
  else window.localStorage.setItem(DEV_USER_KEY, JSON.stringify(user));
}

async function fetchSessionUser(): Promise<AuthSessionUser | null> {
  const response = await fetch("/api/auth/me", { credentials: "include" });
  if (response.status === 401) return null;
  if (!response.ok) return null;
  const payload = await response.json() as { user?: AuthSessionUser | null };
  return payload.user ?? null;
}

async function provisionAccount(input: SignUpInput) {
  const response = await fetch("/api/auth/provision", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fullName: input.fullName, businessName: input.businessName }),
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(payload.error || "Could not finish account setup.");
  }
}

async function maybeProvisionFromMetadata() {
  if (!backendConfigured) return;
  const supabase = createSupabaseBrowserClient();
  const { data } = await supabase.auth.getUser();
  const metadata = data.user?.user_metadata;
  const fullName = typeof metadata?.full_name === "string" ? metadata.full_name : "";
  const businessName = typeof metadata?.business_name === "string" ? metadata.business_name : "";
  if (!fullName || !businessName) return;
  await provisionAccount({ fullName, businessName, email: data.user?.email ?? "", password: "" });
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>("loading");
  const [user, setUser] = useState<AuthSessionUser | null>(null);
  const hasAuthBackend = backendConfigured;
  const isDevelopmentFallback = !hasAuthBackend && isDevRuntime();

  const applyUser = useCallback((nextUser: AuthSessionUser | null, nextStatus: AuthStatus = nextUser ? "authenticated" : "unauthenticated") => {
    if (nextUser?.email && isBrowser()) {
      const email = nextUser.email.trim().toLowerCase();
      const previous = window.localStorage.getItem("threadflo:last-account");
      if (previous && previous !== email) clearAccountWorkspace();
      window.localStorage.setItem("threadflo:last-account", email);
    }
    setUser(nextUser);
    setStatus(nextStatus);
    if (!hasAuthBackend && isDevRuntime()) {
      setDevAuthCookie(Boolean(nextUser));
      writeDevelopmentUser(nextUser);
    }
  }, [hasAuthBackend]);

  const refreshSession = useCallback(async () => {
    try {
      if (hasAuthBackend) {
        const sessionUser = await fetchSessionUser();
        applyUser(sessionUser);
        return;
      }
      applyUser(readDevelopmentUser());
    } catch {
      applyUser(null);
    }
  }, [applyUser, hasAuthBackend]);

  useEffect(() => {
    let mounted = true;
    let unsubscribe: (() => void) | undefined;

    async function boot() {
      try {
        if (hasAuthBackend) {
          const supabase = createSupabaseBrowserClient();
          const { data } = await supabase.auth.getSession();
          if (!mounted) return;

          if (data.session) {
            const sessionUser = await fetchSessionUser();
            if (!mounted) return;
            applyUser(sessionUser);
          } else {
            applyUser(null);
          }

          const listener = supabase.auth.onAuthStateChange(async (event, session) => {
            if (!mounted) return;
            if (event === "SIGNED_OUT") {
              applyUser(null);
              return;
            }
            if (!session) {
              applyUser(null, event === "TOKEN_REFRESHED" ? "session_expired" : "unauthenticated");
              return;
            }
            const sessionUser = await fetchSessionUser().catch(() => null);
            if (!mounted) return;
            applyUser(sessionUser);
          });
          unsubscribe = () => listener.data.subscription.unsubscribe();
          return;
        }

        if (!mounted) return;
        applyUser(readDevelopmentUser());
      } catch {
        // Configuration or session lookup failures must never leave public auth
        // screens permanently disabled in the loading state.
        if (mounted) applyUser(null);
      }
    }

    boot();
    return () => {
      mounted = false;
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
        if (error) {
          return { ok: false, error: error.message, code: "invalid_credentials" };
        }
        const sessionUser = await fetchSessionUser();
        if (!sessionUser?.businessId) {
          await maybeProvisionFromMetadata().catch(() => undefined);
        }
        const enrichedUser = await fetchSessionUser();
        applyUser(enrichedUser);
        return { ok: true, user: enrichedUser };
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
        const { data, error } = await supabase.auth.signUp({
          email,
          password: input.password,
          options: { data: { full_name: fullName, business_name: businessName, role: "owner" } },
        });
        if (error) return { ok: false, error: error.message };

        if (!data.session) {
          return {
            ok: true,
            user: null,
            message: "Account created. Confirm your email, then log in to finish setup.",
          };
        }

        try {
          await provisionAccount(input);
        } catch (provisionError) {
          const message = provisionError instanceof Error ? provisionError.message : "Could not finish account setup.";
          return { ok: false, error: message };
        }

        const sessionUser = await fetchSessionUser();
        applyUser(sessionUser);
        return { ok: true, user: sessionUser, message: "Account created." };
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

  const signOut = useCallback(async () => {
    if (hasAuthBackend) {
      const supabase = createSupabaseBrowserClient();
      await supabase.auth.signOut();
      await fetch("/api/auth/signout", { method: "POST", credentials: "include" }).catch(() => undefined);
    }
    writeDevelopmentUser(null);
    setDevAuthCookie(false);
    clearPwaCaches();
    applyUser(null);
  }, [applyUser, hasAuthBackend]);

  const value = useMemo<AuthContextValue>(() => ({
    status,
    user,
    hasAuthBackend,
    isDevelopmentFallback,
    backendConfigured,
    signIn,
    signUp,
    signOut,
    refreshSession,
  }), [hasAuthBackend, isDevelopmentFallback, refreshSession, signIn, signOut, signUp, status, user]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider");
  return value;
}

// Re-export role helpers for client components that need module checks.
export { canAccessModule } from "@/lib/auth-access";
export type { AppRole, AppModule, AuthSessionUser } from "@/lib/auth-types";
