import type {
  Transfer,
  TransferAction,
  TransferDiscrepancy,
  TransferWriteOff,
} from "./transfers";
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const object = (v: unknown): v is Record<string, any> =>
  Boolean(v) && typeof v === "object" && !Array.isArray(v);
const quantity = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) && v >= 0;
export type TransferIntent = {
  entity: string;
  operation: string;
  action: TransferAction;
  document: Transfer;
  arrivals?: { id: string; quantity: number }[];
  discrepancy?: TransferDiscrepancy;
  writeOff?: TransferWriteOff;
};
const closed = (line: any) =>
  Math.round((line.received + (line.writtenOff || 0)) * 1000) / 1000;
export type RetainedTransfer = {
  version: 2;
  actor: string;
  business: string;
  request: TransferIntent;
};
export function validTransferIntent(v: unknown): v is TransferIntent {
  if (
    !object(v) ||
    !uuid.test(v.entity) ||
    !uuid.test(v.operation) ||
    !["save", "dispatch", "receive_now", "arrive", "discrepancy", "write_off"].includes(
      v.action,
    ) ||
    !object(v.document)
  )
    return false;
  const d = v.document;
  if (
    !uuid.test(d.id) ||
    d.entity !== v.entity ||
    !Number.isSafeInteger(d.revision) ||
    d.revision < 0 ||
    !uuid.test(d.from) ||
    !uuid.test(d.to) ||
    d.from === d.to ||
    !/^\d{4}-\d{2}-\d{2}$/.test(d.date) ||
    !Number.isFinite(Date.parse(d.date)) ||
    new Date(d.date).toISOString().slice(0, 10) !== d.date ||
    !Array.isArray(d.lines) ||
    !d.lines.length ||
    d.lines.length > 100
  )
    return false;
  if (
    d.lines.some(
      (l: any) =>
        !object(l) ||
        !uuid.test(l.id) ||
        !uuid.test(l.stockId) ||
        !uuid.test(l.productId) ||
        !quantity(l.quantity) ||
        l.quantity === 0 ||
        !quantity(l.received) ||
        (l.writtenOff !== undefined && !quantity(l.writtenOff)) ||
        closed(l) > l.quantity ||
        typeof l.unit !== "string" ||
        !l.unit,
    )
  )
    return false;
  if (
    new Set(d.lines.map((l: any) => l.id)).size !== d.lines.length ||
    new Set(d.lines.map((l: any) => l.stockId)).size !== d.lines.length
  )
    return false;
  if (
    v.action === "arrive" &&
    (!Array.isArray(v.arrivals) ||
      !v.arrivals.length ||
      v.arrivals.some(
        (x: any) =>
          !object(x) ||
          !uuid.test(x.id) ||
          !quantity(x.quantity) ||
          !d.lines.some((l: any) => l.id === x.id),
      ) ||
      new Set(v.arrivals.map((x: any) => x.id)).size !== v.arrivals.length)
  )
    return false;
  if (
    v.action === "discrepancy" &&
    (!object(v.discrepancy) ||
      typeof v.discrepancy.reason !== "string" ||
      !v.discrepancy.reason.trim() ||
      v.discrepancy.reason.length > 2000 ||
      !Array.isArray(v.discrepancy.lines) ||
      !v.discrepancy.lines.length ||
      v.discrepancy.lines.some(
        (x: any) =>
          !object(x) ||
          !uuid.test(x.id) ||
          !quantity(x.quantity) ||
          !d.lines.some((l: any) => l.id === x.id),
      ) ||
      new Set(v.discrepancy.lines.map((x: any) => x.id)).size !==
        v.discrepancy.lines.length)
  )
    return false;
  if (
    v.action === "write_off" &&
    (!object(v.writeOff) ||
      typeof v.writeOff.reason !== "string" ||
      v.writeOff.reason.trim().length < 3 ||
      !Array.isArray(v.writeOff.lines) ||
      !v.writeOff.lines.length ||
      v.writeOff.lines.some(
        (x: any) =>
          !object(x) ||
          !quantity(x.quantity) ||
          x.quantity === 0 ||
          !d.lines.some((l: any) => l.id === x.id),
      ) ||
      new Set(v.writeOff.lines.map((x: any) => x.id)).size !==
        v.writeOff.lines.length)
  )
    return false;
  return true;
}
export function retainedTransfer(
  value: unknown,
  scope: { actor: string; business: string; entity: string },
): RetainedTransfer | null {
  return object(value) &&
    value.version === 2 &&
    value.actor === scope.actor &&
    value.business === scope.business &&
    validTransferIntent(value.request) &&
    value.request.entity === scope.entity
    ? (value as RetainedTransfer)
    : null;
}
/** The existing server hash is SHA256 of the original JSON byte order. The
 * retained request is never rebuilt/reordered for retry or result checking. */
export async function transferIntentHash(request: TransferIntent) {
  const bytes = new TextEncoder().encode(JSON.stringify(request));
  return Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
}
export function transferAcknowledgement(
  value: unknown,
  request: TransferIntent,
  hash: string,
): Transfer | null {
  if (
    !object(value) ||
    value.version !== 1 ||
    value.entity !== request.entity ||
    value.operation !== request.operation ||
    value.requestHash !== hash ||
    !object(value.document)
  )
    return null;
  const d = value.document;
  if (
    d.id !== request.document.id ||
    d.entity !== request.entity ||
    d.revision !== request.document.revision + 1 ||
    d.from !== request.document.from ||
    d.to !== request.document.to ||
    d.date !== request.document.date ||
    !Array.isArray(d.lines) ||
    d.lines.length !== request.document.lines.length ||
    new Set(d.lines.map((line: any) => line.id)).size !== d.lines.length
  )
    return null;
  if (
    !["draft", "in_transit", "arrived"].includes(d.status) ||
    (request.action === "save" && d.status !== "draft") ||
    (request.action === "receive_now" && d.status !== "arrived") ||
    (request.action === "dispatch" && d.status !== "in_transit") ||
    (request.action === "discrepancy" && d.status !== "in_transit") ||
    (["arrive", "write_off"].includes(request.action) &&
      d.status !==
        (d.lines.every((line: any) => closed(line) === line.quantity)
          ? "arrived"
          : "in_transit"))
  )
    return null;
  if (
    d.lines.some((l: any) => {
      const original = request.document.lines.find((x) => x.id === l.id);
      return (
        !original ||
        l.stockId !== original.stockId ||
        l.productId !== original.productId ||
        l.quantity !== original.quantity ||
        l.unit !== original.unit ||
        !quantity(l.received) ||
        closed(l) > l.quantity ||
        (l.writtenOff || 0) !==
          Math.round(
            ((request.action === "arrive" || request.action === "discrepancy" || request.action === "write_off" ? original.writtenOff || 0 : 0) +
              (request.action === "write_off"
                ? request.writeOff?.lines.find((x) => x.id === l.id)?.quantity || 0
                : 0)) * 1000,
          ) / 1000 ||
        (["save", "dispatch"].includes(request.action) && l.received !== 0) ||
        (request.action === "receive_now" && l.received !== l.quantity) ||
        (request.action === "arrive" &&
          l.received !==
            Math.round(
              (original.received +
                (request.arrivals?.find((x) => x.id === l.id)?.quantity || 0)) *
                1000,
            ) /
              1000) ||
        (["discrepancy", "write_off"].includes(request.action) && l.received !== original.received)
      );
    })
  )
    return null;
  if (request.action === "discrepancy") {
    const entries = d.discrepancies,
      prior = request.document.discrepancies || [];
    if (
      JSON.stringify(entries?.at(-1)?.attachmentIds || []) !==
        JSON.stringify(request.discrepancy?.attachmentIds || []) ||
      !Array.isArray(entries) ||
      entries.length !== prior.length + 1 ||
      JSON.stringify(entries.slice(0, -1)) !== JSON.stringify(prior) ||
      entries.at(-1)?.id !== request.operation ||
      entries.at(-1)?.reason !== request.discrepancy?.reason.trim() ||
      JSON.stringify(entries.at(-1)?.lines) !==
        JSON.stringify(request.discrepancy?.lines.filter((x) => x.quantity > 0))
    )
      return null;
  }
  if (request.action === "write_off") {
    const last = d.writeOffs?.at?.(-1);
    if (
      d.writeOffs?.length !== (request.document.writeOffs?.length || 0) + 1 ||
      last?.id !== request.operation ||
      last?.reason !== request.writeOff?.reason.trim()
    )
      return null;
  }
  return d as Transfer;
}
