import type { Command } from "./workspace";
export type ReviewedReceiptRequest = {
  entity: string;
  operation: string;
  commands: Command[];
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function canonical(value: unknown): string {
  if (!value || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const object = value as Record<string, unknown>;
  return `{${Object.keys(object)
    .filter((key) => object[key] !== undefined)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonical(object[key])}`)
    .join(",")}}`;
}
/** Strict authorised response boundary. A changed command is never accepted as
 * the request the employee reviewed; server verifies the cryptographic proof. */
export function readReviewedReceipt(
  value: unknown,
  original: ReviewedReceiptRequest,
): ReviewedReceiptRequest {
  const body = value as ReviewedReceiptRequest & { version: 1 };
  if (
    !body ||
    body.version !== 1 ||
    body.entity !== original.entity ||
    body.operation !== original.operation ||
    !uuid.test(body.operation) ||
    !Array.isArray(body.commands) ||
    body.commands.length !== original.commands.length
  )
    throw Error("Reviewed output identities could not be verified.");
  const ids = new Set<string>();
  let count = 0;
  for (let i = 0; i < body.commands.length; i++) {
    const next = body.commands[i],
      before = original.commands[i];
    if (!next || !next.payload)
      throw Error("Reviewed output identities could not be verified.");
    const payload = { ...next.payload };
    delete payload.identityReview;
    const beforePayload = { ...before.payload };
    delete beforePayload.identityReview;
    if (
      canonical({ ...next, payload }) !==
      canonical({ ...before, payload: beforePayload })
    )
      throw Error("The original receipt changed during review.");
    const review = next.payload.identityReview,
      expected = next.payload.outputs.filter(
        (row: Record<string, unknown>) =>
          row.stage === "finished" &&
          ["pcs", "pc", "piece", "pieces", "set", "sets"].includes(
            String(row.unit).toLowerCase(),
          ),
      );
    if (
      !review ||
      review.version !== 1 ||
      typeof review.hash !== "string" ||
      !/^[0-9a-f]{64}$/.test(review.hash) ||
      !Array.isArray(review.outputs) ||
      review.outputs.length !== expected.length
    )
      throw Error("Reviewed output identities could not be verified.");
    for (let j = 0; j < expected.length; j++) {
      const output = expected[j],
        map = review.outputs[j],
        allocations = output.allocations ?? [
          { location: next.payload.location, quantity: output.quantity },
        ];
      if (
        !map ||
        map.outputId !== output.id ||
        !Array.isArray(map.pieces) ||
        map.pieces.length !== Number(output.quantity)
      )
        throw Error("Reviewed output identities could not be verified.");
      for (const piece of map.pieces) {
        if (
          !piece ||
          !uuid.test(piece.id) ||
          piece.barcode !==
            `UF-${piece.id.replaceAll("-", "").toUpperCase()}` ||
          ids.has(piece.id) ||
          !allocations.some(
            (row: { location: string }) => row.location === piece.location,
          )
        )
          throw Error("Reviewed output identities could not be verified.");
        ids.add(piece.id);
        if (++count > 5000)
          throw Error(
            "Reviewed output identities exceed the safe batch limit.",
          );
      }
      for (const allocation of allocations)
        if (
          map.pieces.filter(
            (piece: { location: string }) =>
              piece.location === allocation.location,
          ).length !== Number(allocation.quantity)
        )
          throw Error("Reviewed output receiving locations changed.");
    }
  }
  return {
    entity: body.entity,
    operation: body.operation,
    commands: body.commands,
  };
}
