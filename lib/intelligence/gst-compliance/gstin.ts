import { createHash } from "node:crypto";
import { gstinState } from "@/lib/tax/gst";

const CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** GSTIN check character (mod-36 weighted sum over the first 14 characters). */
export function gstinCheckChar(first14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const value = CHARS.indexOf(first14[i]);
    if (value < 0) return "";
    const product = value * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return CHARS[(36 - (sum % 36)) % 36];
}

/** Format and state come from lib/tax/gst.ts `gstinState`; the checksum is added here. */
export function gstinIssue(value: string): string | null {
  if (!value) return "missing";
  if (!gstinState(value)) return "format_or_state";
  if (gstinCheckChar(value.slice(0, 14)) !== value[14]) return "checksum";
  return null;
}

export const stableHash = (value: unknown, length = 16) =>
  createHash("sha256")
    .update(JSON.stringify(value))
    .digest("hex")
    .slice(0, length);

/** Half-up integer division, matching `divide` in lib/tax/gst.ts. */
export const divideHalfUp = (amount: bigint, by: bigint) =>
  (amount + by / BigInt(2)) / by;
