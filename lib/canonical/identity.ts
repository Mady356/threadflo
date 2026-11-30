/**
 * Complete external identity.
 *
 * A connection is not part of the key. Uniqueness is the provider account plus
 * the scope the provider actually guarantees: account, dataset, or parent.
 * SKUs never enter this key.
 */
export type IdentityScope = "account" | "dataset" | "parent";

export type ExternalIdentityInput = {
  businessId: string;
  provider: string;
  providerAccountId: string;
  connectionId: string | null;
  datasetKey: string | null;
  objectType: string;
  scope: IdentityScope;
  parentKey: string | null;
  externalId: string | null;
};

export type IdentityKey = {
  businessId: string;
  provider: string;
  providerAccountId: string;
  scope: IdentityScope;
  datasetKey: string | null;
  objectType: string;
  parentKey: string | null;
  externalId: string;
};

export type IdentityFailure =
  | "missing_identifier"
  | "empty_component"
  | "parent_required"
  | "parent_forbidden"
  | "dataset_required"
  | "dataset_forbidden"
  | "account_required";

export type BuiltIdentity =
  | { ok: true; key: IdentityKey; connectionId: string | null }
  | { ok: false; reason: IdentityFailure };

const required = (value: string | null | undefined, empty: IdentityFailure): string | IdentityFailure => {
  if (value == null) return empty;
  if (value.trim() === "" || value !== value.trim()) return "empty_component";
  return value;
};

export function completeIdentityKey(input: ExternalIdentityInput): BuiltIdentity {
  const businessId = required(input.businessId, "empty_component");
  const provider = required(input.provider, "empty_component");
  const providerAccountId = required(input.providerAccountId, "account_required");
  const objectType = required(input.objectType, "empty_component");
  if (businessId === "empty_component" || provider === "empty_component" || objectType === "empty_component") {
    return { ok: false, reason: "empty_component" };
  }
  if (providerAccountId === "account_required" || providerAccountId === "empty_component") {
    return { ok: false, reason: providerAccountId };
  }
  if (input.externalId == null) return { ok: false, reason: "missing_identifier" };
  const externalId = required(input.externalId, "empty_component");
  if (externalId === "empty_component") return { ok: false, reason: "missing_identifier" };

  if (input.scope === "account") {
    if (input.parentKey) return { ok: false, reason: "parent_forbidden" };
    if (input.datasetKey) return { ok: false, reason: "dataset_forbidden" };
  } else if (input.scope === "dataset") {
    if (input.parentKey) return { ok: false, reason: "parent_forbidden" };
    const datasetKey = required(input.datasetKey, "dataset_required");
    if (datasetKey === "dataset_required" || datasetKey === "empty_component") return { ok: false, reason: "dataset_required" };
  } else if (input.parentKey == null) {
    return { ok: false, reason: "parent_required" };
  } else {
    const parentKey = required(input.parentKey, "parent_required");
    if (parentKey === "parent_required" || parentKey === "empty_component") return { ok: false, reason: "parent_required" };
    if (input.datasetKey) return { ok: false, reason: "dataset_forbidden" };
  }

  const key: IdentityKey = {
    businessId,
    provider,
    providerAccountId,
    scope: input.scope,
    datasetKey: input.scope === "dataset" ? input.datasetKey : null,
    objectType,
    parentKey: input.scope === "parent" ? input.parentKey : null,
    externalId: externalId as string,
  };
  return { ok: true, key, connectionId: input.connectionId };
}

/** Length-independent encoding. Component boundaries cannot collide. */
export function identityKeyMaterial(key: IdentityKey): string {
  return JSON.stringify([
    "extid:v1",
    key.businessId,
    key.provider,
    key.providerAccountId,
    key.scope,
    key.datasetKey,
    key.objectType,
    key.parentKey,
    key.externalId,
  ]);
}

export type AccountAlias = {
  fromAccountId: string;
  toAccountId: string;
  status: "proposed" | "verified";
};

export function resolveProviderAccount(accountId: string, aliases: AccountAlias[]):
  | { ok: true; accountId: string; migrated: boolean }
  | { ok: false; reason: "account_migration_conflict" } {
  const verified = aliases.filter((alias) => alias.status === "verified" && alias.fromAccountId === accountId);
  const targets = new Set(verified.map((alias) => alias.toAccountId));
  if (targets.size > 1) return { ok: false, reason: "account_migration_conflict" };
  if (targets.size === 1) return { ok: true, accountId: [...targets][0], migrated: true };
  return { ok: true, accountId, migrated: false };
}

export type IdentityDecision = {
  action: "recycle" | "same_entity";
  actorId: string;
  at: string;
  reason: "recycle" | "manual" | "rename" | "account_migration";
};

export type IdentityRecord = {
  identityId: string;
  key: IdentityKey;
  material: string;
  generation: number;
  status: "current" | "superseded";
  connectionIds: string[];
  decisions: IdentityDecision[];
};

export class IdentityRegistry {
  readonly records: IdentityRecord[] = [];
  private sequence = 0;

  observe(input: ExternalIdentityInput, options?: {
    aliases?: AccountAlias[];
    decision?: IdentityDecision;
  }):
    | { ok: true; identityId: string; created: boolean; generation: number; material: string }
    | { ok: false; reason: string } {
    const account = resolveProviderAccount(input.providerAccountId, options?.aliases ?? []);
    if (!account.ok) return account;
    const built = completeIdentityKey({ ...input, providerAccountId: account.accountId });
    if (!built.ok) return built;
    const material = identityKeyMaterial(built.key);
    const current = this.records.find((row) => row.status === "current" && row.material === material);
    if (current) {
      if (built.connectionId && !current.connectionIds.includes(built.connectionId)) current.connectionIds.push(built.connectionId);
      return { ok: true, identityId: current.identityId, created: false, generation: current.generation, material };
    }
    const prior = this.records.filter((row) => row.material === material && row.status === "superseded");
    if (prior.length && !options?.decision) return { ok: false, reason: "reappearance_requires_review" };
    if (prior.length && options?.decision?.action === "same_entity") {
      const latest = prior[prior.length - 1];
      latest.status = "current";
      latest.decisions.push(options.decision);
      if (built.connectionId && !latest.connectionIds.includes(built.connectionId)) latest.connectionIds.push(built.connectionId);
      return { ok: true, identityId: latest.identityId, created: false, generation: latest.generation, material };
    }
    const generation = prior.reduce((max, row) => Math.max(max, row.generation), 0) + 1;
    const identityId = `idn_${++this.sequence}`;
    this.records.push({
      identityId,
      key: built.key,
      material,
      generation,
      status: "current",
      connectionIds: built.connectionId ? [built.connectionId] : [],
      decisions: options?.decision ? [options.decision] : [],
    });
    return { ok: true, identityId, created: true, generation, material };
  }

  supersede(identityId: string, decision: IdentityDecision): { ok: true } | { ok: false; reason: string } {
    const row = this.records.find((item) => item.identityId === identityId && item.status === "current");
    if (!row) return { ok: false, reason: "current_identity_missing" };
    if (!decision.actorId || !decision.at) return { ok: false, reason: "actor_required" };
    row.status = "superseded";
    row.decisions.push(decision);
    return { ok: true };
  }
}

export type MerchantIdentifier = {
  businessId: string;
  kind: "sku" | "barcode" | "purchase_item_code" | "colour_code";
  value: string;
  subjectId: string;
};

/** Duplicate detection is a hint. It never selects a surviving subject. */
export function duplicateSkuGroups(rows: MerchantIdentifier[]): Array<{ businessId: string; sku: string; subjectIds: string[] }> {
  const groups = new Map<string, { businessId: string; sku: string; subjectIds: string[] }>();
  for (const row of rows) {
    if (row.kind !== "sku") continue;
    const sku = row.value.trim().toLowerCase();
    if (!sku) continue;
    const mapKey = `${row.businessId}\u0000${sku}`;
    const group = groups.get(mapKey) ?? { businessId: row.businessId, sku, subjectIds: [] };
    group.subjectIds.push(row.subjectId);
    groups.set(mapKey, group);
  }
  return [...groups.values()].filter((group) => new Set(group.subjectIds).size > 1);
}
