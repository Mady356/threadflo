import { createHash } from "node:crypto";
import type { Command } from "@/lib/production/workspace";

export type OutputIdentity = { id: string; barcode: string; location: string };
export type OutputIdentityReview = {
  version: 1;
  hash: string;
  outputs: { outputId: string; pieces: OutputIdentity[] }[];
};
const serialUnits = new Set(["pcs", "pc", "piece", "pieces", "set", "sets"]);
/** Separate from the legacy byte-order-sensitive replay hash. Arrays retain
 * their reviewed order; JSON object keys have one canonical ordering. */
function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") {
    const json = JSON.stringify(value);
    if (
      json === undefined ||
      (typeof value === "number" && !Number.isFinite(value))
    )
      throw Error("Invalid reviewed receipt value");
    return json;
  }
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const object = value as Record<string, unknown>;
  return `{${Object.keys(object)
    .sort()
    .filter((key) => object[key] !== undefined)
    .map((key) => `${JSON.stringify(key)}:${canonical(object[key])}`)
    .join(",")}}`;
}
function allocatedId(parts: unknown[]): string {
  const bytes = createHash("sha256")
    .update(canonical(parts))
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6] & 15) | 128; // UUIDv8, versioned SHA-256 namespace.
  bytes[8] = (bytes[8] & 63) | 128;
  const h = bytes.toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
/** Called only after the normal authorised V2 command validation. This
 * allocates future identities, not stock/reservations/printable labels. */
export function reviewedOutputIdentities(
  scope: { business: string; group: string; entity: string },
  command: Command,
): OutputIdentityReview {
  const payload = { ...command.payload };
  delete payload.identityReview;
  const hash = createHash("sha256")
    .update(
      canonical({ entity: scope.entity, command: { ...command, payload } }),
    )
    .digest("hex");
  if (
    command.action !== "receive" ||
    payload.version !== 2 ||
    !Array.isArray(payload.outputs)
  )
    throw Error("Review an incremental receipt before confirmation");
  let count = 0;
  const outputs = payload.outputs
    .filter(
      (output: any) =>
        output.stage === "finished" &&
        serialUnits.has(String(output.unit).toLowerCase()),
    )
    .map((output: any) => {
      const allocations = output.allocations ?? [
          { location: payload.location, quantity: output.quantity },
        ],
        pieces: OutputIdentity[] = [];
      if (
        !Array.isArray(allocations) ||
        !Number.isSafeInteger(Number(output.quantity)) ||
        Number(output.quantity) < 1
      )
        throw Error("Review exact received piece quantities");
      let total = 0;
      for (const destination of allocations) {
        const n = Number(destination.quantity);
        if (
          !Number.isSafeInteger(n) ||
          n < 0 ||
          typeof destination.location !== "string"
        )
          throw Error("Review exact receiving locations");
        total += n;
        count += n;
        if (count > 5000)
          throw Error("This receipt exceeds the 5,000-piece processing limit");
        for (let piece = 0; piece < n; piece++) {
          const id = allocatedId([
            "threadflo:production-received-piece:v1",
            scope.business,
            scope.group,
            scope.entity,
            command.operationId,
            hash,
            output.id,
            destination.location,
            piece,
          ]);
          pieces.push({
            id,
            barcode: `UF-${id.replaceAll("-", "").toUpperCase()}`,
            location: destination.location,
          });
        }
      }
      if (
        total !== Number(output.quantity) ||
        new Set(pieces.map((piece) => piece.id)).size !== pieces.length
      )
        throw Error("Review exact received piece allocations");
      return { outputId: output.id, pieces };
    });
  return { version: 1, hash, outputs };
}
export function verifyOutputIdentityReview(
  scope: { business: string; group: string; entity: string },
  command: Command,
): OutputIdentityReview {
  const expected = reviewedOutputIdentities(scope, command);
  if (canonical(command.payload.identityReview) !== canonical(expected))
    throw Error(
      "Received item details changed. Review the exact output barcodes again before confirming.",
    );
  return expected;
}
