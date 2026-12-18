/**
 * Organization signup rules. No live database and no email provider.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  PRODUCTION_SITE_URL,
  VERIFICATION_PENDING_MESSAGE,
  VERIFICATION_RESEND_LIMIT,
  VERIFICATION_RESEND_WINDOW_MS,
  RateLimiter,
  admittedStaffPhone,
  appEntryBlock,
  authCallbackUrl,
  canAccessOrganization,
  classifySignUpResponse,
  existingAccountAction,
  isPublicAuthPath,
  passwordResetRedirectUrl,
  productionAuthCallbackUrl,
  productionPasswordResetRedirectUrl,
  provisioningBlock,
  readPendingOrganization,
  safeAuthNextPath,
} from "../lib/auth/onboarding";
import {
  DEFAULT_LOCATION_NAME,
  DEFAULT_LOCATION_TYPE,
  ProfileAlreadyExistsError,
  provisionOrganization,
  type OrganizationBusiness,
  type OrganizationProfile,
  type OrganizationRepository,
} from "../lib/auth/provision-organization";

type MemoryUser = {
  id: string;
  email: string;
  createdAt: string;
  confirmedAt: string | null;
  metadata: Record<string, unknown>;
};

class MemoryOrganizationRepository implements OrganizationRepository {
  businesses: OrganizationBusiness[] = [];
  groups: { id: string; name: string; authBusinessId: string }[] = [];
  profiles: OrganizationProfile[] = [];
  branches: { id: string; businessGroupId: string; name: string }[] = [];
  locations: { id: string; entityId: string; businessGroupId: string; name: string; locationType: string }[] = [];
  failProfile = false;
  private sequence = 1;

  private nextId(prefix: string) {
    const id = `${prefix}-${this.sequence}`;
    this.sequence += 1;
    return id;
  }

  async findProfile(userId: string) {
    return this.profiles.find((profile) => profile.userId === userId) ?? null;
  }

  async findBusiness(id: string) {
    return this.businesses.find((business) => business.id === id) ?? null;
  }

  async insertBusiness(name: string) {
    const business = { id: this.nextId("business"), name };
    this.businesses.push(business);
    return business;
  }

  async deleteBusiness(id: string) {
    this.businesses = this.businesses.filter((business) => business.id !== id);
  }

  async upsertGroup(group: { id: string; name: string; authBusinessId: string }) {
    this.groups = this.groups.filter((item) => item.id !== group.id);
    this.groups.push(group);
  }

  async deleteGroup(id: string) {
    this.groups = this.groups.filter((group) => group.id !== id);
  }

  async insertProfile(profile: { userId: string; businessId: string; fullName: string }) {
    if (this.failProfile) throw new Error("profile insert failed");
    if (this.profiles.some((item) => item.userId === profile.userId)) throw new ProfileAlreadyExistsError();
    const created = {
      id: this.nextId("profile"),
      userId: profile.userId,
      businessId: profile.businessId,
      fullName: profile.fullName,
      role: "owner" as const,
    };
    this.profiles.push(created);
    return created;
  }

  async findBranch(businessGroupId: string) {
    return this.branches.find((branch) => branch.businessGroupId === businessGroupId) ?? null;
  }

  async insertBranch(input: { businessGroupId: string; name: string }) {
    const branch = { id: this.nextId("branch"), ...input };
    this.branches.push(branch);
    return branch;
  }

  async findLocation(entityId: string) {
    return this.locations.find((location) => location.entityId === entityId) ?? null;
  }

  async insertLocation(input: { entityId: string; businessGroupId: string; name: string; locationType: string }) {
    this.locations.push({ id: this.nextId("location"), ...input });
  }
}

function signup(users: MemoryUser[], input: { email: string; fullName: string; businessName: string }, now = "2026-09-27T18:00:00.000Z") {
  const existing = users.find((user) => user.email === input.email);
  if (existing) {
    return classifySignUpResponse({
      errorMessage: "User already registered",
      hasSession: false,
      emailConfirmed: Boolean(existing.confirmedAt),
    });
  }
  users.push({
    id: `user-${users.length + 1}`,
    email: input.email,
    createdAt: now,
    confirmedAt: null,
    metadata: {
      full_name: input.fullName,
      business_name: input.businessName,
      role: "owner",
      pending_organization: true,
    },
  });
  return classifySignUpResponse({ hasSession: false, emailConfirmed: false, identities: [{ id: "new" }] });
}

async function finishVerification(users: MemoryUser[], repo: MemoryOrganizationRepository, email: string, viaCallback: boolean) {
  const user = users.find((item) => item.email === email);
  assert.ok(user);
  if (!user.confirmedAt) user.confirmedAt = "2026-09-27T18:02:00.000Z";
  if (viaCallback) {
    user.metadata = { ...user.metadata, organization_email_verified: true, pending_organization: false };
  }
  const block = provisioningBlock({
    emailConfirmedAt: user.confirmedAt,
    createdAt: user.createdAt,
    metadata: user.metadata,
    viaConfirmationCallback: viaCallback,
  });
  assert.equal(block, null);
  const pending = readPendingOrganization(user.metadata);
  assert.ok(pending);
  return provisionOrganization(repo, { userId: user.id, fullName: pending.fullName, businessName: pending.businessName });
}

export async function runAuthOnboardingTests() {
  const users: MemoryUser[] = [];
  const repo = new MemoryOrganizationRepository();
  assert.equal(signup(users, { email: "owner@example.com", fullName: "Advik Owner", businessName: "Advik Textiles" }), "pending");
  assert.equal(users[0].confirmedAt, null);
  assert.equal(repo.businesses.length, 0);
  assert.equal(repo.profiles.length, 0);
  assert.equal(canAccessOrganization({ emailConfirmed: false, businessId: null }), false);
  assert.equal(canAccessOrganization({ emailConfirmed: false, businessId: "someone-else" }), false);
  assert.equal(appEntryBlock({ emailConfirmedAt: null, createdAt: users[0].createdAt, metadata: users[0].metadata }), "unverified");

  const created = await finishVerification(users, repo, "owner@example.com", true);
  assert.equal(created.created, true);
  assert.equal(repo.businesses.length, 1);
  assert.equal(repo.groups.length, 1);
  assert.equal(repo.groups[0].id, repo.businesses[0].id);
  assert.equal(repo.profiles.length, 1);
  assert.equal(repo.profiles[0].role, "owner");
  assert.equal(repo.branches.length, 1);
  assert.equal(repo.branches[0].name, "Advik Textiles");
  assert.equal(repo.locations.length, 1);
  assert.equal(repo.locations[0].name, DEFAULT_LOCATION_NAME);
  assert.equal(repo.locations[0].locationType, DEFAULT_LOCATION_TYPE);
  assert.equal(canAccessOrganization({ emailConfirmed: true, businessId: created.business.id }), true);

  const replay = await finishVerification(users, repo, "owner@example.com", true);
  assert.equal(replay.created, false);
  assert.equal(replay.business.id, created.business.id);
  assert.equal(repo.businesses.length, 1);
  assert.equal(repo.groups.length, 1);
  assert.equal(repo.profiles.length, 1);
  assert.equal(repo.branches.length, 1);
  assert.equal(repo.locations.length, 1);

  assert.equal(signup(users, { email: "owner@example.com", fullName: "Other", businessName: "Other Org" }), "existing");
  assert.equal(existingAccountAction("confirmed"), "login");
  assert.equal(users.length, 1);
  assert.equal(repo.businesses.length, 1);

  const pendingUsers: MemoryUser[] = [];
  assert.equal(signup(pendingUsers, { email: "pending@example.com", fullName: "Pending", businessName: "Pending Org" }), "pending");
  assert.equal(existingAccountAction("pending"), "resend");
  assert.equal(appEntryBlock({
    emailConfirmedAt: null,
    createdAt: pendingUsers[0].createdAt,
    metadata: pendingUsers[0].metadata,
  }), "unverified");
  const limiter = new RateLimiter();
  assert.equal(limiter.allow("pending@example.com", VERIFICATION_RESEND_LIMIT, VERIFICATION_RESEND_WINDOW_MS, 0).ok, true);
  assert.equal(limiter.allow("pending@example.com", VERIFICATION_RESEND_LIMIT, VERIFICATION_RESEND_WINDOW_MS, 1_000).ok, false);
  assert.equal(limiter.allow("pending@example.com", VERIFICATION_RESEND_LIMIT, VERIFICATION_RESEND_WINDOW_MS, VERIFICATION_RESEND_WINDOW_MS).ok, true);

  const orphanRepo = new MemoryOrganizationRepository();
  const orphans: MemoryUser[] = [{
    id: "orphan-1",
    email: "orphan@example.com",
    createdAt: "2026-09-27T18:00:00.000Z",
    confirmedAt: "2026-09-27T18:05:00.000Z",
    metadata: { full_name: "Orphan Owner", business_name: "Orphan Textiles", role: "owner" },
  }];
  const resumed = await finishVerification(orphans, orphanRepo, "orphan@example.com", false);
  assert.equal(resumed.created, true);
  assert.equal(orphanRepo.businesses[0].name, "Orphan Textiles");
  const resumedAgain = await finishVerification(orphans, orphanRepo, "orphan@example.com", false);
  assert.equal(resumedAgain.created, false);
  assert.equal(orphanRepo.businesses.length, 1);

  assert.equal(provisioningBlock({
    emailConfirmedAt: "2026-09-27T18:05:00.000Z",
    createdAt: "2026-09-27T18:00:00.000Z",
    metadata: { role: "owner" },
    viaConfirmationCallback: true,
  }), "missing_metadata");

  const otherRepo = new MemoryOrganizationRepository();
  const first = await provisionOrganization(otherRepo, { userId: "owner-a", fullName: "A", businessName: "Organization A" });
  const second = await provisionOrganization(otherRepo, { userId: "owner-b", fullName: "B", businessName: "Organization B" });
  assert.notEqual(first.business.id, second.business.id);
  assert.deepEqual(
    otherRepo.profiles.filter((profile) => profile.userId === "owner-a").map((profile) => profile.businessId),
    [first.business.id],
  );
  assert.deepEqual(
    otherRepo.profiles.filter((profile) => profile.userId === "owner-b").map((profile) => profile.businessId),
    [second.business.id],
  );

  const rollback = new MemoryOrganizationRepository();
  rollback.failProfile = true;
  await assert.rejects(provisionOrganization(rollback, { userId: "owner-c", fullName: "C", businessName: "Rolled Back" }));
  assert.equal(rollback.businesses.length, 0);
  assert.equal(rollback.groups.length, 0);
  assert.equal(rollback.profiles.length, 0);

  const race = new MemoryOrganizationRepository();
  const winner = await provisionOrganization(race, { userId: "owner-d", fullName: "D", businessName: "Winner" });
  let lookups = 0;
  race.findProfile = async (userId) => {
    lookups += 1;
    if (userId === "owner-d" && lookups === 1) return null;
    return race.profiles.find((profile) => profile.userId === userId) ?? null;
  };
  race.insertProfile = async () => {
    throw new ProfileAlreadyExistsError();
  };
  const raced = await provisionOrganization(race, { userId: "owner-d", fullName: "D", businessName: "Second attempt" });
  assert.equal(raced.business.id, winner.business.id);
  assert.equal(race.businesses.length, 1);
  assert.equal(race.groups.length, 1);

  assert.equal(productionAuthCallbackUrl(), `${PRODUCTION_SITE_URL}/auth/callback`);
  assert.equal(
    productionPasswordResetRedirectUrl(),
    `${PRODUCTION_SITE_URL}/auth/callback?next=%2Fauth%2Freset-password`,
  );
  // Production sign-in moved from the marketing host to app.threadflo.in.
  assert.equal(passwordResetRedirectUrl("https://app.threadflo.in"), productionPasswordResetRedirectUrl());
  assert.equal(passwordResetRedirectUrl("http://localhost:3000"), "http://localhost:3000/auth/callback?next=%2Fauth%2Freset-password");
  assert.equal(passwordResetRedirectUrl("https://threadflo-preview.vercel.app"), "https://threadflo-preview.vercel.app/auth/callback?next=%2Fauth%2Freset-password");
  assert.equal(authCallbackUrl("http://localhost:3000"), "http://localhost:3000/auth/callback");
  assert.equal(safeAuthNextPath("/auth/reset-password"), "/auth/reset-password");
  assert.equal(safeAuthNextPath("https://evil.example/steal"), "/");
  assert.equal(safeAuthNextPath("/?businessId=other-org"), "/");
  assert.equal(VERIFICATION_PENDING_MESSAGE.includes("Check your email"), true);
  assert.equal(classifySignUpResponse({ hasSession: true, emailConfirmed: true, identities: [{ id: "auto" }] }), "confirmation_disabled");
  assert.equal(appEntryBlock({
    emailConfirmedAt: "2026-09-27T18:00:00.100Z",
    createdAt: "2026-09-27T18:00:00.000Z",
    metadata: { pending_organization: true, full_name: "A", business_name: "B", role: "owner" },
  }), "confirmation_disabled");
  assert.equal(appEntryBlock({
    emailConfirmedAt: "2026-09-27T18:02:00.000Z",
    createdAt: "2026-09-27T18:00:00.000Z",
    metadata: { pending_organization: true, full_name: "A", business_name: "B", role: "owner" },
  }), null);
  assert.equal(readPendingOrganization({ full_name: "A", business_name: "B", role: "sales" }), null);
  const invitation = "A".repeat(43);
  assert(isPublicAuthPath("/join/" + invitation));
  assert(isPublicAuthPath("/api/onboarding/invitations/" + invitation + "/otp"));
  assert(isPublicAuthPath("/api/onboarding/invitations/" + invitation + "/accept"));
  assert.equal(isPublicAuthPath("/api/onboarding/invitations"), false);
  assert.equal(isPublicAuthPath("/api/onboarding/otp/send"), false);
  assert.equal(isPublicAuthPath("/join/missing"), false);
  const phone = "+12025550104";
  assert(admittedStaffPhone(phone, { threadflo_invited_phone: "12025550104" }));
  assert.equal(admittedStaffPhone(phone, { threadflo_invited_phone: "12025550108" }), false);
  assert.equal(admittedStaffPhone(phone, {}), false);
  assert.equal(appEntryBlock({ emailConfirmedAt: null, createdAt: null, metadata: { threadflo_invited_phone: "12025550104" } }), "unverified");
  assert.equal(appEntryBlock({ emailConfirmedAt: null, createdAt: null, metadata: null, verifiedStaffPhone: true }), null);
  assert.equal(provisioningBlock({
    emailConfirmedAt: null, createdAt: null, metadata: { full_name: "A", business_name: "B", role: "owner" },
    viaConfirmationCallback: true,
  }), "unverified");

  const server = readFileSync("lib/server/auth.ts", "utf8");
  const client = readFileSync("lib/auth.tsx", "utf8");
  const register = readFileSync("app/api/auth/register/route.ts", "utf8");
  const activate = readFileSync("app/api/auth/activate/route.ts", "utf8");
  const callback = readFileSync("app/auth/callback/route.ts", "utf8");
  assert.equal(/email_confirm\s*:/.test(server), false);
  assert.equal(server.includes("createUser"), false);
  assert.equal(server.includes("activateUnconfirmedAccount"), false);
  assert.equal(server.includes("provisioningBlock"), true);
  assert.equal(client.includes("/api/auth/register"), false);
  assert.equal(client.includes("/api/auth/activate"), false);
  assert.equal(/email_confirm\s*:/.test(client), false);
  assert.equal(register.includes("createUser"), false);
  assert.equal(/email_confirm\s*:/.test(register), false);
  assert.equal(activate.includes("410"), true);
  assert.equal(/email_confirm\s*:/.test(activate), false);
  assert.equal(/email_confirm\s*:/.test(callback), false);
  assert.equal(callback.includes("provisionVerifiedOwnerFromSession"), true);
  assert.equal(callback.includes("verifyOtp"), true);
  assert.equal(callback.includes("exchangeCodeForSession"), true);
}
