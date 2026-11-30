/**
 * Business capability profile, stored as the `capability_profile` key of the existing business_settings table.
 * Absent means today's behaviour (every module on), so Palki needs no row. Modules are hidden, never altered.
 */
export const CAPABILITIES = ["purchase", "production", "sales", "inventory", "accounting", "ecommerce", "intelligence"] as const;
export type Capability = (typeof CAPABILITIES)[number];
export type CapabilityProfile = { version: 1; capabilities: Record<Capability, boolean>; trackingDefault: "serialized" | "quantity" | null };

export const CAPABILITY_PROFILE_KEY = "capability_profile";
export const FULL_PROFILE: CapabilityProfile = {
  version: 1, trackingDefault: null,
  capabilities: Object.fromEntries(CAPABILITIES.map(c => [c, true])) as Record<Capability, boolean>,
};
// Purchase receives, Sales issues and Production moves stock; they cannot run without the stock ledger.
const NEEDS_INVENTORY: Capability[] = ["purchase", "production", "sales"];

export function parseCapabilityProfile(raw: unknown): CapabilityProfile {
  if (raw == null) return FULL_PROFILE;
  if (typeof raw !== "object" || Array.isArray(raw)) throw Error("invalid_capability_profile");
  const value = raw as { version?: unknown; capabilities?: unknown; trackingDefault?: unknown };
  if (value.version !== 1 || typeof value.capabilities !== "object" || value.capabilities === null) throw Error("invalid_capability_profile");
  const given = value.capabilities as Record<string, unknown>;
  if (Object.keys(given).some(k => !(CAPABILITIES as readonly string[]).includes(k))) throw Error("unknown_capability");
  // An omitted capability keeps its current default (on); only an explicit false turns a module off.
  const capabilities = Object.fromEntries(CAPABILITIES.map(c => {
    if (given[c] !== undefined && typeof given[c] !== "boolean") throw Error("invalid_capability_profile");
    return [c, given[c] !== false];
  })) as Record<Capability, boolean>;
  if (!capabilities.inventory && NEEDS_INVENTORY.some(c => capabilities[c])) throw Error("inventory_required");
  const trackingDefault = value.trackingDefault ?? null;
  if (trackingDefault !== null && trackingDefault !== "serialized" && trackingDefault !== "quantity") throw Error("invalid_tracking_default");
  return { version: 1, capabilities, trackingDefault };
}

/** Navigation filter for ModuleNavigation's MODULES; "/more" always stays. Not wired until the founder approves. */
export function visibleModules<T extends { href: string }>(profile: CapabilityProfile, modules: readonly T[]): T[] {
  return modules.filter(m => {
    const key = m.href.replace(/^\//, "");
    return !(CAPABILITIES as readonly string[]).includes(key) || profile.capabilities[key as Capability];
  });
}

/** Server-side read with a service client; a malformed stored profile is an error, not a silent full profile. */
export async function readCapabilityProfile(
  db: { from(table: string): any },
  businessGroupId: string,
): Promise<CapabilityProfile> {
  const { data, error } = await db.from("business_settings").select("setting_value")
    .eq("business_group_id", businessGroupId).eq("setting_key", CAPABILITY_PROFILE_KEY).maybeSingle();
  if (error) throw error;
  return parseCapabilityProfile(data?.setting_value ?? null);
}
