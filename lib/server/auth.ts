import {perfSpan} from '@/lib/server/performance';
import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { isAppRole } from "@/lib/auth-access";
import { isTemporaryAuthError } from "@/lib/auth/session-policy";
import { googleSignInOn } from "@/lib/auth/google";
import { admittedStaffPhone, appEntryBlock, provisioningBlock, readPendingOrganization } from "@/lib/auth/onboarding";
import {
  ensureDefaultWorkspace,
  OrganizationProvisionError,
  ProfileAlreadyExistsError,
  provisionOrganization,
  type OrganizationRepository,
} from "@/lib/auth/provision-organization";
import type { AppRole, AuthSessionUser, BusinessRecord, UserProfileRecord } from "@/lib/auth-types";
import { createSupabaseAdminClient, hasSupabaseAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export { SIGN_IN_EXPIRED } from "@/lib/auth/messages";
import { SIGN_IN_EXPIRED } from "@/lib/auth/messages";

export class AuthError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status = 401, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function loadProfileForUser(userId: string): Promise<{ profile: UserProfileRecord | null; business: BusinessRecord | null }> {
  if (!isSupabaseConfigured()) return { profile: null, business: null };

  const supabase = await createSupabaseServerClient();
  // One round trip: the business is embedded through user_profiles.business_id.
  const { data: row, error: profileError } = await supabase
    .from("user_profiles")
    .select("*, business:businesses(*)")
    .eq("user_id", userId)
    .maybeSingle();

  if (profileError || !row) return { profile: null, business: null };

  const { business, ...profile } = row as UserProfileRecord & { business: BusinessRecord | BusinessRecord[] | null };
  return {
    profile: profile as UserProfileRecord,
    business: (Array.isArray(business) ? business[0] : business) ?? null,
  };
}

/** Session bearer forwarded only to the independently verifying research identity service. */
export async function getResearchIdentityAccessToken(): Promise<string | null> {
  if (!isSupabaseConfigured()) return null;
  const bearer = (await headers()).get("authorization");
  if (bearer?.startsWith("Bearer ")) return bearer.slice(7);
  const supabase = await createSupabaseServerClient();
  return (await supabase.auth.getSession()).data.session?.access_token ?? null;
}

export async function getCurrentUser(): Promise<AuthSessionUser | null> {
  if (!isSupabaseConfigured()) return null;

  const headerStore = await headers();
  const authorization = headerStore.get("authorization");
  const bearer = authorization?.startsWith("Bearer ") ? authorization.slice("Bearer ".length).trim() : "";

  const supabase = await createSupabaseServerClient();
  // Verify the access token's signature locally with the project's ES256 key (JWKS is
  // cached per process). An expired token is refreshed first by the SDK. Revocation
  // takes effect when the short-lived access token expires.
  const { data: verified, error } = bearer
    ? await perfSpan("auth_token",()=>supabase.auth.getClaims(bearer))
    : await perfSpan("auth_token",()=>supabase.auth.getClaims());
  if (isTemporaryAuthError(error)) throw new AuthError("Authentication temporarily unavailable", 503);
  const claims = verified?.claims;
  if (error || !claims?.sub) return null;
  const email = typeof claims.email === "string" ? claims.email : "";
  if (!email && !admittedStaffPhone(claims.phone, claims.app_metadata)) return null;
  const user = { id: claims.sub, email, phone: typeof claims.phone === "string" ? claims.phone : null, user_metadata: (claims.user_metadata ?? {}) as Record<string, unknown> };

  const { profile, business } = await perfSpan("auth_profile_business",()=>loadProfileForUser(user.id));
  const role = profile?.role && isAppRole(profile.role) ? profile.role : null;
  if (!email && (!profile?.business_id || !role || role === "owner")) return null;

  return {
    id: user.id,
    email: user.email || "",
    phone: user.phone || null,
    name: profile?.full_name ?? (typeof user.user_metadata?.full_name === "string" ? user.user_metadata.full_name : null),
    businessId: business?.id ?? profile?.business_id ?? null,
    businessName: business?.name ?? (typeof user.user_metadata?.business_name === "string" ? user.user_metadata.business_name : null),
    role,
    source: "supabase",
  };
}

export async function getCurrentBusiness(): Promise<BusinessRecord | null> {
  const user = await getCurrentUser();
  if (!user?.businessId || !isSupabaseConfigured()) return null;

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.from("businesses").select("*").eq("id", user.businessId).maybeSingle();
  if (error || !data) return null;
  return data as BusinessRecord;
}

export async function getCurrentUserRole(): Promise<AppRole | null> {
  const user = await getCurrentUser();
  return user?.role ?? null;
}

export async function requireAuth(): Promise<AuthSessionUser> {
  const user = await getCurrentUser();
  if (!user) throw new AuthError(SIGN_IN_EXPIRED);
  return user;
}

export async function requireRole(allowedRoles: AppRole[]): Promise<AuthSessionUser> {
  const user = await requireAuth();
  if (!user.role || !allowedRoles.includes(user.role)) {
    throw new AuthError("Insufficient permissions", 403);
  }
  return user;
}

const provisionLocks = new Map<string, Promise<{ business: BusinessRecord; profile: UserProfileRecord; created: boolean }>>();

function requireAdmin() {
  if (!hasSupabaseAdminClient()) {
    throw new AuthError("Account provisioning is not configured. Set SUPABASE_SERVICE_ROLE_KEY and apply migration 007.", 503);
  }
  return createSupabaseAdminClient();
}

function organizationRepository(admin: ReturnType<typeof createSupabaseAdminClient>): OrganizationRepository {
  return {
    async findProfile(userId) {
      const { data, error } = await admin.from("user_profiles").select("*").eq("user_id", userId).maybeSingle();
      if (error) throw new OrganizationProvisionError("failed", "Could not read the user profile.");
      if (!data) return null;
      const profile = data as UserProfileRecord;
      return {
        id: profile.id,
        userId: profile.user_id,
        businessId: profile.business_id,
        fullName: profile.full_name,
        role: "owner",
      };
    },
    async findBusiness(id) {
      const { data, error } = await admin.from("businesses").select("*").eq("id", id).maybeSingle();
      if (error) throw new OrganizationProvisionError("failed", "Could not read the organization.");
      if (!data) return null;
      const business = data as BusinessRecord;
      return { id: business.id, name: business.name };
    },
    async insertBusiness(name) {
      const { data, error } = await admin.from("businesses").insert({ name }).select("*").single();
      if (error || !data) throw new OrganizationProvisionError("failed", "Could not create the organization.");
      return { id: data.id, name: data.name };
    },
    async deleteBusiness(id) {
      await admin.from("businesses").delete().eq("id", id);
    },
    async upsertGroup(group) {
      const result = await admin.from("business_groups").upsert({
        id: group.id,
        name: group.name,
        auth_business_id: group.authBusinessId,
        is_demo: false,
      });
      if (result.error) throw new OrganizationProvisionError("failed", "Could not create the organization.");
    },
    async deleteGroup(id) {
      await admin.from("business_groups").delete().eq("id", id);
    },
    async insertProfile(profile) {
      const { data, error } = await admin.from("user_profiles").insert({
        user_id: profile.userId,
        business_id: profile.businessId,
        full_name: profile.fullName,
        role: "owner",
      }).select("*").single();
      if (error || !data) {
        if (error?.code === "23505" || /duplicate|unique/i.test(error?.message || "")) throw new ProfileAlreadyExistsError();
        throw new OrganizationProvisionError("failed", "Could not create the organization.");
      }
      const created = data as UserProfileRecord;
      return {
        id: created.id,
        userId: created.user_id,
        businessId: created.business_id,
        fullName: created.full_name,
        role: "owner",
      };
    },
    async findBranch(businessGroupId) {
      const existing = await admin.from("company_entities").select("id").eq("business_group_id", businessGroupId).limit(1);
      if (existing.error) throw new OrganizationProvisionError("failed", "Could not read the first branch.");
      return existing.data?.[0] ? { id: existing.data[0].id } : null;
    },
    async insertBranch(input) {
      const entity = await admin.from("company_entities").insert({
        name: input.name,
        business_group_id: input.businessGroupId,
      }).select("id").single();
      if (entity.error || !entity.data) throw new OrganizationProvisionError("failed", "Could not create the first branch.");
      return { id: entity.data.id };
    },
    async findLocation(entityId) {
      const locations = await admin.from("inventory_locations").select("id").eq("company_entity_id", entityId).limit(1);
      if (locations.error) throw new OrganizationProvisionError("failed", "Could not read the first location.");
      return locations.data?.[0] ? { id: locations.data[0].id } : null;
    },
    async insertLocation(input) {
      const location = await admin.from("inventory_locations").insert({
        name: input.name,
        company_entity_id: input.entityId,
        business_group_id: input.businessGroupId,
        location_type: input.locationType,
      });
      if (location.error) throw new OrganizationProvisionError("failed", "Could not create the first location.");
    },
    async rememberOrganization(input) {
      const current = await admin.auth.admin.getUserById(input.userId);
      const metadata = (current.data.user?.user_metadata ?? {}) as Record<string, unknown>;
      await admin.auth.admin.updateUserById(input.userId, {
        user_metadata: {
          ...metadata,
          full_name: input.fullName,
          business_name: input.businessName,
          business_id: input.businessId,
          role: "owner",
          pending_organization: false,
          organization_email_verified: true,
        },
      }).catch(() => undefined);
    },
  };
}

/** Looks up whether an email is already registered. Does not confirm the user or create an organization. */
export async function classifySignupEmail(email: string): Promise<"confirmed" | "pending" | "absent"> {
  const normalized = email.trim().toLowerCase();
  if (!normalized) throw new AuthError("Email is required.", 400);
  const admin = requireAdmin();
  for (let page = 1; page <= 5; page += 1) {
    const listed = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (listed.error) throw new AuthError("Could not check that email.", 500);
    const match = listed.data.users.find((user) => user.email?.toLowerCase() === normalized);
    if (match) return match.email_confirmed_at ? "confirmed" : "pending";
    if (listed.data.users.length < 200) break;
  }
  return "absent";
}

async function markOrganizationEmailVerified(userId: string, metadata: Record<string, unknown>) {
  const admin = requireAdmin();
  const updated = await admin.auth.admin.updateUserById(userId, {
    user_metadata: {
      ...metadata,
      organization_email_verified: true,
      pending_organization: false,
    },
  });
  if (updated.error) throw new AuthError("Could not finish email verification.", 500);
}

/** The signed-in account as Supabase Auth has it now, with a confirmed email. Not taken from the session token. */
export async function requireConfirmedAccount() {
  if (!isSupabaseConfigured()) throw new AuthError("Authentication backend is not configured.", 503);
  const supabase = await createSupabaseServerClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (isTemporaryAuthError(error)) throw new AuthError("Authentication temporarily unavailable", 503);
  if (error || !user?.email) throw new AuthError(SIGN_IN_EXPIRED, 401);
  const block = appEntryBlock({
    emailConfirmedAt: user.email_confirmed_at ?? null,
    createdAt: user.created_at ?? null,
    metadata: user.user_metadata ?? null,
  });
  if (block) throw new AuthError("Confirm your email first.", 403, block);
  const name = user.user_metadata?.full_name ?? user.user_metadata?.name;
  return { id: user.id, email: user.email, name: typeof name === "string" ? name.trim().slice(0, 160) : "" };
}

/**
 * The owner's membership, mobile number as typed, and setup screen. The business already exists, so a
 * failure here is logged and never undoes it.
 */
async function startOwnerSetup(input: { userId: string; businessId: string; mobile: string | null }) {
  const admin = requireAdmin();
  const membership = await admin.from("business_memberships").upsert({
    business_id: input.businessId, user_id: input.userId, role: "owner", mobile_number: input.mobile,
  }, { onConflict: "business_id,user_id" });
  const setup = await admin.from("business_setup").upsert({ business_id: input.businessId }, { onConflict: "business_id", ignoreDuplicates: true });
  for (const result of [membership, setup]) if (result.error) console.error("Owner setup not saved", result.error.code);
}

/** After Google there is an account but no business yet: the owner types its name. Repeated calls return the same one. */
export async function createBusinessFromSession(input: { fullName: string; businessName: string; mobile: string }) {
  const account = await requireConfirmedAccount();
  const repo = organizationRepository(requireAdmin());
  try {
    const result = await provisionOrganization(repo, { userId: account.id, fullName: input.fullName, businessName: input.businessName });
    if (result.created) await startOwnerSetup({ userId: account.id, businessId: result.business.id, mobile: input.mobile });
    return { created: result.created, businessId: result.business.id };
  } catch (error) {
    if (error instanceof OrganizationProvisionError) {
      throw new AuthError(error.code === "missing_metadata" ? "Enter your name and the business name." : "Could not create the business. Try again.",
        error.code === "missing_metadata" ? 400 : 500, error.code);
    }
    throw error;
  }
}

/**
 * Creates the organization for the signed-in user after Supabase has verified the email.
 * Repeated calls return the existing organization.
 */
export async function provisionVerifiedOwnerFromSession(options: { viaConfirmationCallback?: boolean } = {}) {
  if (!isSupabaseConfigured()) throw new AuthError("Authentication backend is not configured.", 503);
  const supabase = await createSupabaseServerClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user?.email) throw new AuthError(SIGN_IN_EXPIRED, 401);

  const existingLock = provisionLocks.get(user.id);
  if (existingLock) return existingLock;

  const run = provisionVerifiedUser(user, options).finally(() => {
    provisionLocks.delete(user.id);
  });
  provisionLocks.set(user.id, run);
  return run;
}

async function provisionVerifiedUser(
  user: { id: string; email?: string; email_confirmed_at?: string | null; created_at?: string; user_metadata?: Record<string, unknown> },
  options: { viaConfirmationCallback?: boolean },
) {
  if (!user.email_confirmed_at) {
    throw new AuthError("Verify your email before opening the organization.", 403, "unverified");
  }

  const admin = requireAdmin();
  const repo = organizationRepository(admin);
  const existing = await repo.findProfile(user.id);
  if (existing) {
    const business = await repo.findBusiness(existing.businessId);
    if (!business) throw new AuthError("Business profile exists but business record is missing.", 500, "business_missing");
    await ensureDefaultWorkspace(repo, business.id, business.name);
    const { data: profile } = await admin.from("user_profiles").select("*").eq("user_id", user.id).maybeSingle();
    const { data: businessRow } = await admin.from("businesses").select("*").eq("id", business.id).maybeSingle();
    return {
      business: businessRow as BusinessRecord,
      profile: profile as UserProfileRecord,
      created: false,
    };
  }

  const metadata = (user.user_metadata ?? {}) as Record<string, unknown>;
  const block = provisioningBlock({
    emailConfirmedAt: user.email_confirmed_at,
    createdAt: user.created_at ?? null,
    metadata,
    viaConfirmationCallback: options.viaConfirmationCallback === true,
  });
  if (block === "missing_metadata") {
    throw new AuthError(
      "This account is verified, but the organization name from signup is missing. We will not attach it to another organization.",
      422,
      "missing_metadata",
    );
  }
  if (block === "confirmation_disabled") {
    throw new AuthError(
      "Email confirmation is not enabled for this project, so the organization was not created.",
      403,
      "confirmation_disabled",
    );
  }
  if (block === "unverified") {
    throw new AuthError("Verify your email before opening the organization.", 403, "unverified");
  }

  if (options.viaConfirmationCallback) await markOrganizationEmailVerified(user.id, metadata);
  const pending = readPendingOrganization(metadata);
  if (!pending) {
    throw new AuthError(
      "This account is verified, but the organization name from signup is missing. We will not attach it to another organization.",
      422,
      "missing_metadata",
    );
  }

  try {
    const result = await provisionOrganization(repo, {
      userId: user.id,
      fullName: pending.fullName,
      businessName: pending.businessName,
    });
    const { data: profile } = await admin.from("user_profiles").select("*").eq("user_id", user.id).maybeSingle();
    const { data: businessRow } = await admin.from("businesses").select("*").eq("id", result.business.id).maybeSingle();
    if (!profile || !businessRow) throw new AuthError("Could not create the organization.", 500);
    if (result.created && googleSignInOn()) {
      const mobile = metadata.mobile_number;
      await startOwnerSetup({ userId: user.id, businessId: result.business.id,
        mobile: typeof mobile === "string" && /^\+\d{7,15}$/.test(mobile) ? mobile : null });
    }
    return {
      business: businessRow as BusinessRecord,
      profile: profile as UserProfileRecord,
      created: result.created,
    };
  } catch (error) {
    if (error instanceof AuthError) throw error;
    if (error instanceof OrganizationProvisionError) {
      const status = error.code === "missing_metadata" ? 422 : 500;
      throw new AuthError(error.message, status, error.code);
    }
    throw new AuthError("Could not create the organization.", 500);
  }
}

// Businesses whose default branch/location this process has already confirmed.
const ensuredWorkspaces = new Set<string>();

export async function ensureWorkspaceForBusiness(businessId: string, businessName: string) {
  if (!hasSupabaseAdminClient() || ensuredWorkspaces.has(businessId)) return;
  await ensureDefaultWorkspace(organizationRepository(createSupabaseAdminClient()), businessId, businessName);
  ensuredWorkspaces.add(businessId);
}

export function authErrorResponse(error: unknown) {
  if (error instanceof AuthError) {
    return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
  }
  return NextResponse.json({ error: "Authentication failed" }, { status: 500 });
}
