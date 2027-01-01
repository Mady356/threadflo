/**
 * Adding an item from the barcode already on it.
 * NEXT_PUBLIC_THREADFLO_BARCODE_ITEMS is read when the app is built:
 *   1               on
 *   anything else   off (the default). New item works as before.
 * Before turning it on, apply supabase/migrations/20270101080000_item_barcodes.sql. See docs/ITEM_BARCODES.md.
 */
export const barcodeItemsOn = (setting = process.env.NEXT_PUBLIC_THREADFLO_BARCODE_ITEMS) => setting === "1";

export type BarcodeAnswer =
  | { kind: "invalid" }
  /** `item` is left out when it belongs to another branch. */
  | { kind: "exists"; item: { id: string; title: string } | null }
  | { kind: "new"; barcode: string };

/** The digits of a product barcode (EAN-13, EAN-8, UPC-A or GTIN-14) whose check digit is right, else null. */
export function productBarcode(value: string): string | null {
  const digits = value.replace(/[\s-]/g, "");
  if (!/^(?:\d{8}|\d{12,14})$/.test(digits) || /^0+$/.test(digits)) return null;
  const sum = [...digits.slice(0, -1)].reverse().reduce((total, digit, i) => total + Number(digit) * (i % 2 ? 1 : 3), 0);
  return (10 - (sum % 10)) % 10 === Number(digits.at(-1)) ? digits : null;
}

/** One phone reads a UPC-A code as 12 digits, another as 13 with a 0 in front. They are the same product. */
export const sameBarcode = (a: string, b: string) => a.replace(/^0+/, "") === b.replace(/^0+/, "");
export const barcodeForms = (barcode: string) => {
  const bare = barcode.replace(/^0+/, "");
  return [...new Set([barcode, ...[8, 12, 13, 14].filter((size) => size >= bare.length).map((size) => bare.padStart(size, "0"))])];
};
