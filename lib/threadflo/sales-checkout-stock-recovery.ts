import type { SalesVisit } from "./sales-visit";
import type { VoucherLine } from "./voucher-config";
import type { RetailPiece } from "./retail-workflow";
import { loadSalePieces, loadSelectedSalePiece } from "./sales-piece-source";
import { pieceMatchesRequested, sameSaleVariant } from "./sales-variant";
import { quantityUnit, sameQuantityUnit } from "./quantity-unit";

export type RecoveryPlace = { id: string; name: string };
export type RecoveryStock = {
  place: RecoveryPlace;
  pieces: (RetailPiece & { productId?: string })[];
  quantity: number;
  more: boolean;
};
export type RecoveryChoice = {
  lineId: string;
  pieceId: string;
  revision: number;
  quantity: number;
  barcode: string;
  colour: string;
  size: string;
};
/** Ephemeral display context only. A reviewed physical choice must not label a
 * different cart/customer/store, and is never saved as financial metadata. */
export function checkoutStockDisplayKey(
  visit: SalesVisit,
  lines: VoucherLine[] = visit.document.lines,
) {
  return JSON.stringify([
    visit.id,
    visit.document.h.company_entity_id,
    visit.document.h.party || "",
    visit.document.h.godown,
    lines.map((line) => [
      line.id,
      line.pid,
      line.qty,
      line.unit,
      line.stockId || "",
      line.stockRevision ?? null,
    ]),
  ]);
}
export function checkoutRecoveryBasis(visit: SalesVisit) {
  return JSON.stringify([
    visit.id,
    visit.revision,
    visit.document.h.company_entity_id,
    visit.document.h.godown,
    visit.document.lines,
  ]);
}
/** The compact recovery can act only on one actual variant. Broader carts keep
 * the complete cart/piece editors; no unavailable line is silently substituted. */
export function checkoutRecoveryTarget(visit: SalesVisit, error: string) {
  const lines = visit.document.lines.filter(
    (line) => line.pid && !line.serviceOnly,
  );
  const line =
    lines.find((row) => error.startsWith(row.name + ":")) ||
    (lines.length && lines.every((row) => sameSaleVariant(lines[0], row))
      ? lines[0]
      : null);
  if (!line || line.sourceSalesOrderId) return null;
  const group = lines.filter((row) => sameSaleVariant(line, row));
  return {
    line,
    group,
    requested: group.reduce((sum, row) => sum + Number(row.qty), 0),
  };
}
export async function readCheckoutRecoveryStock(
  visit: SalesVisit,
  error: string,
  places: RecoveryPlace[],
  options: {
    signal?: AbortSignal;
    fetcher?: typeof fetch;
    sourceOnly?: boolean;
  } = {},
) {
  const target = checkoutRecoveryTarget(visit, error);
  if (!target)
    throw Error("Review each cart line and its exact stock before continuing.");
  const source = String(visit.document.h.godown),
    entity = String(visit.document.h.company_entity_id);
  const ordered = [...places]
    .sort((a, b) => Number(b.id === source) - Number(a.id === source))
    .filter(
      (place, index, all) =>
        all.findIndex((row) => row.id === place.id) === index,
    );
  if (!ordered.some((place) => place.id === source))
    throw Error(
      "The original selling location is unavailable. No cart selection changed.",
    );
  return Promise.all(
    ordered
      .filter((place) => !options.sourceOnly || place.id === source)
      .slice(0, 8)
      .map(async (place) => {
        const page = await loadSalePieces(
          target.line,
          entity,
          place.id,
          options,
        );
        const sourcePieces: (RetailPiece & { productId?: string })[] = [
          ...page.pieces,
        ];
        if (place.id === source && page.hasMore) {
          for (const original of target.group.filter(
            (line) =>
              line.stockId &&
              !sourcePieces.some((piece) => piece.id === line.stockId),
          )) {
            if (!original.stockBarcode)
              throw Error(
                "The original lot is outside this bounded stock page. Reselect its exact identity before changing the cart.",
              );
            const selected = await loadSelectedSalePiece(
              original,
              entity,
              source,
              options,
            );
            if (
              selected &&
              !sourcePieces.some((piece) => piece.id === selected.id)
            )
              sourcePieces.push(selected);
          }
        }
        const seen = new Set<string>();
        for (const piece of sourcePieces) {
          if (
            seen.has(piece.id) ||
            !Number.isSafeInteger(piece.revision) ||
            piece.revision < 0 ||
            typeof piece.serialized !== "boolean" ||
            typeof piece.colour !== "string" ||
            typeof piece.size !== "string" ||
            (piece.barcode !== null && typeof piece.barcode !== "string") ||
            (piece.serialized && (!piece.barcode || piece.quantity !== 1)) ||
            !quantityUnit(piece.unit) ||
            (piece.productId !== undefined &&
              piece.productId !== target.line.pid)
          )
            throw Error(
              "Actual stock could not be verified. No cart selection changed.",
            );
          seen.add(piece.id);
        }
        const pieces = sourcePieces.filter(
          (piece) =>
            pieceMatchesRequested(target.line, piece) &&
            sameQuantityUnit(target.line.unit, piece.unit),
        );
        return {
          place,
          pieces,
          quantity: pieces.reduce((sum, piece) => sum + piece.quantity, 0),
          more: page.hasMore,
        };
      }),
  );
}
/** Retain only identities already deliberately selected in this draft. This
 * neither chooses a replacement nor changes rates, tenders or credit. */
export function retainedCheckoutChoice(
  visit: SalesVisit,
  error: string,
  stock: RecoveryStock,
): RecoveryChoice[] {
  const target = checkoutRecoveryTarget(visit, error);
  if (!target || stock.place.id !== visit.document.h.godown) return [];
  const balances = new Map(
    stock.pieces.map((piece) => [piece.id, piece.quantity]),
  );
  for (const other of visit.document.lines.filter(
    (line) => !target.group.some((row) => row.id === line.id),
  )) {
    if (typeof other.stockId === "string" && balances.has(other.stockId))
      balances.set(
        other.stockId,
        Math.max(0, (balances.get(other.stockId) || 0) - Number(other.qty)),
      );
  }
  return target.group.flatMap((line) => {
    const piece = stock.pieces.find((row) => row.id === line.stockId);
    if (!piece) return [];
    const available = balances.get(piece.id) || 0;
    const quantity = Math.min(
      Number(line.qty),
      available,
      piece.serialized ? 1 : Infinity,
    );
    if (
      !Number.isFinite(quantity) ||
      quantity <= 0 ||
      (!["m", "kg", "g", "l"].includes(quantityUnit(piece.unit)) &&
        !Number.isInteger(quantity))
    )
      return [];
    balances.set(piece.id, available - quantity);
    return [
      {
        lineId: line.id,
        pieceId: piece.id,
        revision: piece.revision,
        quantity,
        barcode: piece.barcode || "",
        colour: piece.colour,
        size: piece.size || "",
      },
    ];
  });
}
export function applyCheckoutRecoveryChoice(
  lines: VoucherLine[],
  groupIds: string[],
  choices: RecoveryChoice[],
) {
  const byLine = new Map(choices.map((choice) => [choice.lineId, choice]));
  if (
    byLine.size !== choices.length ||
    choices.some(
      (choice) =>
        !groupIds.includes(choice.lineId) ||
        !Number.isFinite(choice.quantity) ||
        !Number.isSafeInteger(choice.revision) ||
        choice.revision < 0 ||
        choice.quantity <= 0,
    )
  )
    throw Error("Review the original stock selection again.");
  return lines.flatMap((line) => {
    if (!groupIds.includes(line.id)) return [line];
    const choice = byLine.get(line.id);
    if (!choice) return [];
    if (choice.pieceId !== line.stockId || choice.quantity > Number(line.qty))
      throw Error("The original stock selection changed. Review it again.");
    return [
      {
        ...line,
        qty: choice.quantity,
        stockRevision: choice.revision,
        stockBarcode: choice.barcode,
        pieceColour: choice.colour,
        pieceSize: choice.size,
      },
    ];
  });
}
