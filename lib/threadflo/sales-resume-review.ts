import type { VoucherLine } from "./voucher-config";
import type { RetailPiece } from "./retail-workflow";
import { bindReceiptPrice } from "./sales-pricing";
import { sameQuantityUnit } from "./quantity-unit";
import { pieceMatchesRequested } from "./sales-variant";

/** Review the saved physical identity, not the catalogue's unreserved total.
 * Reading a draft never reprices it or releases its own Sales Order holds. */
export function savedExactPieceChanged(
  line: VoucherLine,
  piece: RetailPiece | null,
  otherSelectedQuantity = 0,
) {
  const quantity = Number(line.qty);
  return (
    !piece ||
    piece.id !== line.stockId ||
    !Number.isFinite(quantity) ||
    quantity <= 0 ||
    !Number.isFinite(otherSelectedQuantity) ||
    otherSelectedQuantity < 0 ||
    piece.quantity + 1e-6 < quantity + otherSelectedQuantity ||
    (piece.serialized && quantity + otherSelectedQuantity !== 1) ||
    Boolean(line.stockBarcode && piece.barcode !== line.stockBarcode) ||
    Boolean(
      line.pieceSerialized && piece.revision !== Number(line.stockRevision),
    ) ||
    !sameQuantityUnit(line.unit, piece.unit) ||
    !pieceMatchesRequested(line, piece) ||
    Boolean(line.colourWasKnown && line.pieceColour !== piece.colour) ||
    Boolean(line.pieceSize && line.pieceSize !== piece.size)
  );
}

export function savedAutomaticPriceReview(
  line: VoucherLine,
  source: {
    piece?: RetailPiece | null;
    catalogue?: {
      rate: number;
      priceKnown?: boolean;
      wholesaleRate?: number | null;
    };
  },
):
  | { kind: "unchanged" }
  | { kind: "unverified" }
  | { kind: "changed"; rate: number } {
  if (
    line.priceBinding !== "catalogue" ||
    line.priceOverridden ||
    line.sourceSalesOrderId
  )
    return { kind: "unchanged" };
  if (line.stockId) {
    if (
      !source.piece ||
      (line.pricingChannel === "Wholesale" && !source.catalogue)
    )
      return { kind: "unverified" };
    const current = bindReceiptPrice(line, {
      retailPreset: source.piece.retailPreset,
      wholesalePreset: source.catalogue?.wholesaleRate,
    });
    return current.priceKnown === false
      ? { kind: "unverified" }
      : Number(current.rate) !== Number(line.rate)
        ? { kind: "changed", rate: Number(current.rate) }
        : { kind: "unchanged" };
  }
  if (!source.catalogue || source.catalogue.priceKnown === false)
    return { kind: "unverified" };
  return Number(source.catalogue.rate) !== Number(line.rate)
    ? { kind: "changed", rate: Number(source.catalogue.rate) }
    : { kind: "unchanged" };
}
