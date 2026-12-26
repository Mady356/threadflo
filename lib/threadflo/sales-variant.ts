import type { VoucherLine } from './voucher-config';

const value = (v: unknown) => String(v ?? '').trim();
/** Colour and size are stored joined by " · ". Screens show "Navy / M". Display only: never compare or store this. */
export function variantLabel(variant: unknown) {
  return value(variant).replace(' · ', ' / ');
}
/** A browsing choice is a constraint, not a physical-stock fact. */
export function requestedVariant(line: VoucherLine) {
  return { colour: value(line.requestedColour), size: value(line.requestedSize) };
}
type VariantLine = Pick<VoucherLine,'pid'> & Partial<Pick<VoucherLine,'unit'|'variant'|'pieceColour'|'pieceSize'|'requestedColour'|'requestedSize'>>;
export function sameSaleVariant(a: VariantLine, b: VariantLine) {
  return a.pid === b.pid && a.unit === b.unit &&
    value(a.requestedColour || a.pieceColour) === value(b.requestedColour || b.pieceColour) &&
    value(a.requestedSize || a.pieceSize) === value(b.requestedSize || b.pieceSize) &&
    value(a.variant) === value(b.variant);
}
export function saleLineMergeKey(line: VoucherLine) {
  return JSON.stringify([line.pid, line.unit, line.rate, line.disc || 0,
    value(line.requestedColour || line.pieceColour), value(line.requestedSize || line.pieceSize),
    value(line.variant), line.sourceSalesOrderId || '', line.sourceSalesOrderLineId || '',
    line.tax_profile || '', line.gst || '', line.handover || '', line.handoverExplicit || false,
    line.instructions || '', line.readyDate || '', line.deliveryAddress || '']);
}
export function pieceMatchesRequested(line: VoucherLine, piece: {colour?: string;size?: string}, suppliedColour?: string) {
  const requested = requestedVariant(line);
  return (!requested.colour || requested.colour === value(piece.colour || suppliedColour)) &&
    (!requested.size || requested.size === value(piece.size));
}
