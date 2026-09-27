/**
 * Creates one organization for a verified owner.
 * A later insert failure deletes only the business rows created by that attempt.
 * The auth user is never deleted here.
 */

export const DEFAULT_LOCATION_NAME = "Main Store Floor";
export const DEFAULT_LOCATION_TYPE = "godown";

export function defaultBranchName(businessName: string) {
  const name = businessName.trim().replace(/\s+/g, " ");
  return name || "Main Store";
}

export class ProfileAlreadyExistsError extends Error {
  constructor() {
    super("Profile already exists");
    this.name = "ProfileAlreadyExistsError";
  }
}

export class OrganizationProvisionError extends Error {
  code: "missing_metadata" | "business_missing" | "failed";

  constructor(code: OrganizationProvisionError["code"], message: string) {
    super(message);
    this.name = "OrganizationProvisionError";
    this.code = code;
  }
}

export type OrganizationBusiness = { id: string; name: string };
export type OrganizationProfile = {
  id: string;
  userId: string;
  businessId: string;
  fullName: string;
  role: "owner";
};

export type OrganizationRepository = {
  findProfile(userId: string): Promise<OrganizationProfile | null>;
  findBusiness(id: string): Promise<OrganizationBusiness | null>;
  insertBusiness(name: string): Promise<OrganizationBusiness>;
  deleteBusiness(id: string): Promise<void>;
  upsertGroup(group: { id: string; name: string; authBusinessId: string }): Promise<void>;
  deleteGroup(id: string): Promise<void>;
  insertProfile(profile: { userId: string; businessId: string; fullName: string }): Promise<OrganizationProfile>;
  findBranch(businessGroupId: string): Promise<{ id: string } | null>;
  insertBranch(input: { businessGroupId: string; name: string }): Promise<{ id: string }>;
  findLocation(entityId: string): Promise<{ id: string } | null>;
  insertLocation(input: { entityId: string; businessGroupId: string; name: string; locationType: string }): Promise<void>;
  rememberOrganization?(input: { userId: string; fullName: string; businessName: string; businessId: string }): Promise<void>;
};

export type ProvisionedOrganization = {
  business: OrganizationBusiness;
  profile: OrganizationProfile;
  created: boolean;
};

export async function ensureDefaultWorkspace(
  repo: OrganizationRepository,
  businessId: string,
  businessName: string,
) {
  let branch = await repo.findBranch(businessId);
  if (!branch) {
    branch = await repo.insertBranch({ businessGroupId: businessId, name: defaultBranchName(businessName) });
  }
  const location = await repo.findLocation(branch.id);
  if (!location) {
    await repo.insertLocation({
      entityId: branch.id,
      businessGroupId: businessId,
      name: DEFAULT_LOCATION_NAME,
      locationType: DEFAULT_LOCATION_TYPE,
    });
  }
}

export async function provisionOrganization(
  repo: OrganizationRepository,
  input: { userId: string; fullName: string; businessName: string },
): Promise<ProvisionedOrganization> {
  const fullName = input.fullName.trim().replace(/\s+/g, " ").slice(0, 160);
  const businessName = input.businessName.trim().replace(/\s+/g, " ").slice(0, 160);
  if (!input.userId || !fullName || !businessName) {
    throw new OrganizationProvisionError("missing_metadata", "Organization details from signup are missing.");
  }

  const existing = await repo.findProfile(input.userId);
  if (existing) return reuseOrganization(repo, existing);

  const business = await repo.insertBusiness(businessName);
  try {
    await repo.upsertGroup({ id: business.id, name: businessName, authBusinessId: business.id });
  } catch (error) {
    await repo.deleteBusiness(business.id);
    throw error;
  }

  let profile: OrganizationProfile;
  try {
    profile = await repo.insertProfile({ userId: input.userId, businessId: business.id, fullName });
  } catch (error) {
    await repo.deleteGroup(business.id);
    await repo.deleteBusiness(business.id);
    if (error instanceof ProfileAlreadyExistsError) {
      const winner = await repo.findProfile(input.userId);
      if (!winner) throw new OrganizationProvisionError("failed", "Could not create the organization.");
      return reuseOrganization(repo, winner);
    }
    throw error instanceof OrganizationProvisionError
      ? error
      : new OrganizationProvisionError("failed", "Could not create the organization.");
  }

  await repo.rememberOrganization?.({
    userId: input.userId,
    fullName,
    businessName,
    businessId: business.id,
  });
  await ensureDefaultWorkspace(repo, business.id, businessName);
  return { business, profile, created: true };
}

async function reuseOrganization(
  repo: OrganizationRepository,
  profile: OrganizationProfile,
): Promise<ProvisionedOrganization> {
  const business = await repo.findBusiness(profile.businessId);
  if (!business) {
    throw new OrganizationProvisionError("business_missing", "Business profile exists but business record is missing.");
  }
  await ensureDefaultWorkspace(repo, business.id, business.name);
  return { business, profile, created: false };
}
