import assert from "node:assert/strict";
import {
  validTransferIntent,
  retainedTransfer,
  transferAcknowledgement,
  transferIntentHash,
  type TransferIntent,
} from "../lib/production/transfer-intent";
const id = (n: number) =>
  `75000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
async function main() {
  const request: TransferIntent = {
    entity: id(1),
    operation: id(9),
    action: "receive_now",
    document: {
      id: id(2),
      entity: id(1),
      reference: "Draft transfer",
      revision: 0,
      status: "draft",
      from: id(3),
      to: id(4),
      date: "2026-11-24",
      lines: [
        {
          id: id(5),
          stockId: id(6),
          productId: id(7),
          name: "Fictional material",
          code: "TEST",
          unit: "m",
          quantity: 2,
          received: 0,
        },
      ],
      createdBy: id(8),
      createdAt: "",
      updatedAt: "",
    },
  };
  assert(validTransferIntent(request));
  assert(
    !validTransferIntent({
      ...request,
      document: {
        ...request.document,
        lines: [...request.document.lines, ...request.document.lines],
      },
    }),
  );
  assert(!validTransferIntent({ ...request, entity: id(88) }));
  assert(
    !validTransferIntent({
      ...request,
      document: { ...request.document, revision: -1 },
    }),
  );
  const scope = { actor: id(8), business: id(10), entity: id(1) },
    envelope = {
      version: 2,
      actor: scope.actor,
      business: scope.business,
      request,
    };
  assert.deepEqual(retainedTransfer(envelope, scope)?.request, request);
  assert.equal(retainedTransfer(envelope, { ...scope, actor: id(11) }), null);
  assert.equal(
    retainedTransfer(envelope, { ...scope, business: id(11) }),
    null,
  );
  assert.equal(retainedTransfer(envelope, { ...scope, entity: id(11) }), null);
  const hash = await transferIntentHash(request),
    document = {
      ...request.document,
      revision: 1,
      status: "arrived",
      lines: request.document.lines.map((l) => ({
        ...l,
        received: l.quantity,
      })),
    };
  const ack = {
    version: 1,
    entity: request.entity,
    operation: request.operation,
    requestHash: hash,
    document,
  };
  assert(transferAcknowledgement(ack, request, hash));
  assert.equal(
    transferAcknowledgement({ ...ack, operation: id(77) }, request, hash),
    null,
  );
  assert.equal(
    transferAcknowledgement(
      { ...ack, requestHash: "0".repeat(64) },
      request,
      hash,
    ),
    null,
  );
  assert.equal(
    transferAcknowledgement(
      { ...ack, document: { ...document, revision: 0 } },
      request,
      hash,
    ),
    null,
  );
  assert.equal(
    transferAcknowledgement(
      {
        ...ack,
        document: {
          ...document,
          lines: [{ ...document.lines[0], stockId: id(55) }],
        },
      },
      request,
      hash,
    ),
    null,
  );
  const arrival = {
    ...request,
    action: "arrive" as const,
    arrivals: [{ id: id(5), quantity: 1 }],
    document: {
      ...request.document,
      revision: 1,
      status: "in_transit" as const,
    },
  };
  assert(validTransferIntent(arrival));
  assert.equal(
    transferAcknowledgement(
      {
        ...ack,
        requestHash: await transferIntentHash(arrival),
        document: { ...document, revision: 2 },
      },
      arrival,
      await transferIntentHash(arrival),
    ),
    null,
    "Cannot accept a full receipt acknowledgement for a partial arrival",
  );
  console.log(
    "PASS scoped immutable transfer intent, original JSON hash, malformed/foreign recovery, strict source/revision/action/partial-quantity acknowledgements.",
  );
}
void main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
