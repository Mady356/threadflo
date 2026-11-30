/**
 * Canonical presence. Zero is a value. Missing, provider null, unknown,
 * withheld and not applicable stay distinct and never become zero.
 */
export type Presence<T> =
  | { state: "value"; value: T }
  | { state: "provider_null" }
  | { state: "missing" }
  | { state: "unknown" }
  | { state: "withheld" }
  | { state: "not_applicable" };

export function present<T>(value: T): Presence<T> {
  return { state: "value", value };
}

export function requireValue<T>(field: string, presence: Presence<T> | undefined): T {
  if (!presence || presence.state !== "value") {
    const state = presence?.state ?? "missing";
    throw new Error(`present_value_required:${field}:${state}`);
  }
  return presence.value;
}

export function isExplicitZero(presence: Presence<{ minor: bigint } | { amount: bigint }>): boolean {
  if (presence.state !== "value") return false;
  const value = presence.value;
  const amount = "minor" in value ? value.minor : value.amount;
  return amount === 0n;
}
