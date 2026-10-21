import { NextResponse } from "next/server";
import { AuthError, getCurrentUser } from "@/lib/server/auth";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { seedDemoOrganisation, simulateDemoAgents } from "./demo";
import { BridgeError } from "./service";
import { BridgeStoreError, getBridgeStore, MemoryBridgeStore, TenantScopeError } from "./store";
import type { BridgeContext } from "./types";
import type { AuthSessionUser } from "@/lib/auth-types";

/**
 * Who is using Bridge, in which organisation, with what rights.
 * Uses the same Supabase session and user_profiles as the main Threadflo app,
 * so one Threadflo login works on print.threadflo.in.
 */

const MANAGE_ROLES = new Set(["owner", "admin"]);
const VIEW_ONLY_ROLES = new Set(["viewer"]);

export function bridgeContextForUser(user: AuthSessionUser): BridgeContext | null {
  if (!user.businessId) return null;
  const role = user.role ?? "viewer";
  return {
    userId: user.id,
    userName: user.name || user.email.split("@")[0],
    businessId: user.businessId,
    businessName: user.businessName || "Your organisation",
    role,
    canManage: MANAGE_ROLES.has(role),
    canOperate: !VIEW_ONLY_ROLES.has(role),
  };
}

const DEMO_CONTEXT: BridgeContext = {
  userId: "",
  userName: "Meera",
  businessId: "demo-palki",
  businessName: "Palki",
  role: "owner",
  canManage: true,
  canOperate: true,
};

export async function getBridgeContext(): Promise<BridgeContext | null> {
  let ctx: BridgeContext | null = null;
  if (!isSupabaseConfigured()) {
    // Local development without a database: a seeded demo organisation.
    if (process.env.NODE_ENV === "production") return null;
    ctx = DEMO_CONTEXT;
  } else {
    const user = await getCurrentUser();
    if (!user?.businessId) return null;
    ctx = bridgeContextForUser(user);
  }
  if (!ctx) return null;
  const store = getBridgeStore();
  if (store instanceof MemoryBridgeStore) {
    await seedDemoOrganisation(store, ctx.businessId, ctx.businessName);
    await simulateDemoAgents(store, ctx.businessId);
  }
  return ctx;
}

/**
 * Page-level access state for the main Threadflo app. In production this is
 * derived only from the authenticated session and its user_profiles row. The
 * isolated local test mode keeps the existing memory-backed demo context.
 */
export async function getBridgePageAccess(): Promise<{ authenticated: boolean; context: BridgeContext | null }> {
  if (!isSupabaseConfigured()) {
    return { authenticated: process.env.NODE_ENV !== "production", context: await getBridgeContext() };
  }
  const user = await getCurrentUser();
  return { authenticated: Boolean(user), context: user ? bridgeContextForUser(user) : null };
}

export async function requireBridgeContext(): Promise<BridgeContext> {
  const ctx = await getBridgeContext();
  if (!ctx) throw new AuthError("Authentication required", 401);
  return ctx;
}

export function bridgeErrorResponse(error: unknown) {
  if (error instanceof BridgeError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
  if (error instanceof AuthError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
  if (error instanceof TenantScopeError) {
    console.error("[bridge] tenant scope violation", error);
    return NextResponse.json({ error: "Something went wrong." }, { status: 500 });
  }
  if (error instanceof BridgeStoreError) {
    console.error("[bridge] storage unavailable; verify service-role configuration and Bridge migration 053", error);
    return NextResponse.json(
      { error: "Bridge setup is temporarily unavailable.", code: "bridge_backend_unavailable" },
      { status: 503 },
    );
  }
  console.error("[bridge]", error);
  return NextResponse.json({ error: "Something went wrong. Try again." }, { status: 500 });
}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  try {
    const body = await request.json();
    return body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

export function clientIp(request: Request) {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || null;
}
