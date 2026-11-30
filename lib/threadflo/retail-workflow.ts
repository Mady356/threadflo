import { number, type VoucherDocument, type VoucherLine } from './voucher-config';
import type {StockIdentity} from '@/lib/inventory/stock-identity';
import {partitionErrors,partitionIntent} from './receipt-partitions';
import {pieceMatchesRequested} from './sales-variant';
import {bindReceiptPrice} from './sales-pricing';
import {sameQuantityUnit} from './quantity-unit';

export const RETAIL_IDENTITY_VERSION = 3;
export const countableGarment = (unit: unknown) => ['pc','pcs','piece','pieces'].includes(String(unit || 'pcs').trim().toLowerCase());
/** Supplier scope belongs to the purchase document. Within it, the printed article
 * identifies the design; colour, size and OCR descriptions never create a new one.
 * Match the database's item_identity_key normalization without altering the code.
 */
export const designKey = (line: VoucherLine) => line.pid ? `product:${line.pid}` : `invoice:${String(line.supplierCode || '').trim().replace(/\s+/g, ' ').toLowerCase()}`;
/** One representative capture per new design; an ambiguous match is never treated as new. */
export function newDesignPhotoIndices(lines: VoucherLine[]) {
  const seen = new Set<string>();
  return lines.flatMap((line, index) => {
    const key = designKey(line);
    if (!String(line.supplierCode || '').trim() && !line.pid) return [];
    if (seen.has(key)) return [];
    seen.add(key);
    return !line.pid && line.purchaseMatch !== 'ambiguous' && !line.photoUploadId && !line.photo ? [index] : [];
  });
}
export function receiptErrors(doc: VoucherDocument) {
  if (Number(doc.h.item_identity_version) !== RETAIL_IDENTITY_VERSION) return [];
  const errors: string[] = [];
  if (doc.h.physical_receipt_confirmed !== true) errors.push('Confirm the goods physically received.');
  for (const line of doc.lines) {
    errors.push(...partitionErrors(line));
    const received = line.receivedQty === undefined ? number(line.qty) : Number(line.receivedQty);
    const held = Number(line.heldQty || 0);
    if (!Number.isFinite(received) || !Number.isFinite(held) || received < 0 || held < 0 || held > received || received > number(line.qty))
      errors.push(`${line.name}: check received and held quantities.`);
    if (countableGarment(line.unit) && (!Number.isInteger(received) || !Number.isInteger(held))) errors.push(`${line.name}: use whole pieces.`);
    if (line.receiptSellingPrice!=null&&line.receiptSellingPrice!==''&&(!Number.isFinite(Number(line.receiptSellingPrice))||Number(line.receiptSellingPrice)<0||Number(line.receiptSellingPrice)>100000000||Math.abs(Math.round(Number(line.receiptSellingPrice)*100)-Number(line.receiptSellingPrice)*100)>0.000001)) errors.push(`${line.name}: check this receipt's selling price.`);
    if (line.purchaseMatch === 'ambiguous') errors.push(`${line.name}: choose the existing design before recording.`);
  }
  return errors;
}
export function receiptHasDiscrepancy(doc: VoucherDocument) {
  return doc.lines.some(line => Number(line.receivedQty ?? line.qty) !== number(line.qty) || number(line.heldQty) > 0);
}
/** Excludes generated matching/AI/media status and lifecycle fields from the request identity. */
export function purchaseIntent(doc: VoucherDocument) {
  const headerKeys = ['party','company_entity_id','godown','bill_no','date','supplier_name','supplier_gstin','freight','packing','other_ch','tcs','tds','discount_ch','discount_percent','round_off','reverse','tax_treatment','freight_gst','packing_gst','other_ch_gst','physical_receipt_confirmed'];
  const lineKeys = ['id','supplierCode','name','category','qty','unit','rate','disc','gst','hsn','receivedQty','heldQty','selectedProductId'];
  return { id: doc.id, h: Object.fromEntries(headerKeys.map(k => [k, doc.h[k] ?? null])), sourceTotal: doc.sourceTotal ?? null,
    lines: doc.lines.map(line => ({...Object.fromEntries(lineKeys.map(k => [k, line[k] ?? null])),...(line.receiptSellingPrice!=null&&line.receiptSellingPrice!==''?{receiptSellingPrice:Number(line.receiptSellingPrice)}:{}),...(line.receiptVariantPlan?{receiptVariantPlan:line.receiptVariantPlan}:{}),...(line.receivingLocation?{receivingLocation:line.receivingLocation}:{}),...(partitionIntent(line).length?{receiptPartitions:partitionIntent(line)}:{})})) };
}

export type RetailPiece = { id: string; barcode: string | null; quantity: number; colour: string; size?: string; revision: number; unit: string; serialized: boolean; identity?: StockIdentity; retailPreset?:number|null; wholesalePreset?:number|null };
export function stagePiece(line: VoucherLine, piece: RetailPiece, existing: VoucherLine[], colour?: string): VoucherLine {
  if (!piece.id || !Number.isFinite(piece.quantity) || piece.quantity <= 0) throw Error('This piece is unavailable.');
  if (!pieceMatchesRequested(line,piece,colour)) throw Error('This piece does not match the selected colour and size. Choose matching stock or change the cart selection.');
  if (piece.unit && line.unit && !sameQuantityUnit(piece.unit,line.unit)) throw Error('This lot uses a different unit. Review the cart selection.');
  if (piece.serialized && existing.some(l => l.stockBarcode === piece.barcode || l.stockId === piece.id)) throw Error('This piece is already in the cart.');
  const selectedQty=piece.serialized?1:Number(line.qty),otherQty=existing.filter(l=>l.id!==line.id&&l.stockId===piece.id).reduce((n,l)=>n+Number(l.qty),0);
  if(!Number.isFinite(selectedQty)||selectedQty<=0||!Number.isFinite(otherQty)||selectedQty+otherQty>piece.quantity+1e-6)throw Error('This lot has less stock than the quantities selected in the cart. Adjust the cart quantity or choose another lot.');
  return { ...bindReceiptPrice(line,piece), qty: piece.serialized ? 1 : line.qty, stockId: piece.id, stockBarcode: piece.barcode || '',
    stockRevision: piece.revision, pieceSerialized: piece.serialized, pieceColour: piece.colour || colour || '',
    colourWasKnown: Boolean(piece.colour), pieceSize: piece.size || '', unit: piece.unit || line.unit };
}

export function purchaseMatchingKey(doc:VoucherDocument){return JSON.stringify([doc.h.company_entity_id,doc.h.party,doc.h.supplier_name,doc.h.supplier_gstin,doc.lines.map(l=>[l.id,l.supplierCode,l.category,l.name,l.selectedProductId])]);}

/** Custody/quality/reservation predicate shared by all retail read and confirm paths. */
export const saleableUnit=(u:{status?:string;quantity?:unknown;metadata?:Record<string,unknown>})=>u.status==='in_stock'&&Number(u.quantity)>0&&!u.metadata?.reservation&&!u.metadata?.condition&&u.metadata?.inventoryStage!=='wip'&&(u.metadata?.ownership??'business')==='business';
/** A held piece is usable only in the exact matching SO line, revalidated under
 * the commit transaction's source-order and physical-stock locks. */
export const saleableForOrderLine=(u:{status?:string;quantity?:unknown;metadata?:Record<string,unknown>},line:VoucherLine)=>saleableUnit(u)||Boolean(line.sourceSalesOrderId&&line.sourceSalesOrderLineId&&u.status==='reserved'&&Number(u.quantity)>0&&!u.metadata?.salesVisit&&!u.metadata?.salesLine&&!u.metadata?.condition&&(u.metadata?.ownership??'business')==='business'&&u.metadata?.inventoryStage!=='wip'&&u.metadata?.salesOrder===line.sourceSalesOrderId&&u.metadata?.salesOrderLine===line.sourceSalesOrderLineId);
