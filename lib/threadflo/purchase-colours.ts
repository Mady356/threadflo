import type { VoucherDocument, VoucherLine } from './voucher-config';

export const MAX_PURCHASE_LINES = 150;
export const isDiscreteUnit = (unit: unknown) => ['pc','pcs','piece','pieces','set','sets'].includes(String(unit || 'pcs').toLowerCase());
export function colourCountLimit(line: VoucherLine, remaining = MAX_PURCHASE_LINES) {
  return Math.max(1, Math.min(remaining, isDiscreteUnit(line.unit) ? Math.floor(Number(line.qty) || 1) : MAX_PURCHASE_LINES));
}
/** Capture identities are allocated before upload so every photo keeps its own durable line ID. */
export function splitLineByColours(line: VoucherLine, count: number, id = () => crypto.randomUUID()): VoucherLine[] {
  if (!Number.isInteger(count) || count < 1 || count > colourCountLimit(line)) throw Error('Enter a valid colour count.');
  return Array.from({length: count}, (_, index) => ({
    ...line, id: id(), pid: '', itemMasterId: undefined, code: '', purchaseNewItem: true, needsSetup: false,
    qty: '', colour: '', colourSource: undefined, colourGroupId: line.id, colourIndex: index + 1, colourCount: count,
    invoiceQty: Number(line.qty), photo: undefined, photoUploadId: undefined, visualImageId: undefined,
    clothingProfileId: undefined, visualUploadStatus: undefined,
  }));
}
export function colourQuantityErrors(doc: VoucherDocument) {
  if (Number(doc.h.item_identity_version) !== 2) return [];
  const errors: string[] = [];
  const groups = new Map<string, VoucherLine[]>();
  for (const [index,line] of Array.from(doc.lines.entries())) {
    if (!line.colourGroupId) { errors.push(`Choose the number of colours for item ${index + 1}.`); continue; }
    if(!line.photoUploadId&&!line.photo)errors.push(`Take the photo for colour ${line.colourIndex} of ${line.supplierCode || line.name}.`);
    if(!String(line.unit||'').trim())errors.push(`Enter the unit for ${line.supplierCode || line.name}.`);
    const group = String(line.colourGroupId);
    groups.set(group, [...(groups.get(group) || []), line]);
    if (line.qty === '' || line.qty === undefined || !Number.isFinite(Number(line.qty)) || Number(line.qty) <= 0)
      errors.push(`Enter the quantity for colour ${line.colourIndex} of ${line.supplierCode || line.name}.`);
    else if (isDiscreteUnit(line.unit) && !Number.isInteger(Number(line.qty))) errors.push(`Use whole quantities for ${line.unit || 'pcs'}.`);
  }
  for (const lines of Array.from(groups.values())) {
    const first = lines[0], expected = Number(first.invoiceQty);
    if (!Number.isFinite(expected) || expected <= 0 || lines.length !== Number(first.colourCount) ||
      new Set(lines.map(l=>Number(l.colourIndex))).size !== lines.length || lines.some(l=>!Number.isInteger(Number(l.colourIndex))||Number(l.colourIndex)<1||Number(l.colourIndex)>lines.length) ||
      lines.some(l => Number(l.invoiceQty) !== expected || Number(l.colourCount) !== lines.length || l.unit !== first.unit)) {
      errors.push(`Review all colours for ${first.supplierCode || first.name}.`); continue;
    }
    if (lines.every(l => l.qty !== '' && Number(l.qty) > 0) && Math.abs(lines.reduce((sum,l) => sum + Number(l.qty),0) - expected) > 0.000001)
      errors.push(`${first.supplierCode || first.name}: colour quantities must total ${expected} ${first.unit || 'pcs'} from the invoice.`);
  }
  return Array.from(new Set(errors));
}
