import { scalarText } from "../erp/xml";
import { nativeNumber } from "../shop-reconciliation";
export type ReturnBasis = {
  lineKey: string;
  itemName: string;
  itemSourceId: string | null;
  nativeLineId: string | null;
  invoiceNumber: string;
  quantity: number;
  unit: string;
  hsn: string;
  taxableMinor: number;
  taxMinor: number;
  gstRate: number;
  cgstMinor: number | null;
  sgstMinor: number | null;
  igstMinor: number | null;
  nativeTaxId: string | null;
  taxability?: string;
};
export const nativeRows = (v: unknown): Record<string, any>[] =>
  !v
    ? []
    : (Array.isArray(v) ? v : [v]).filter(
        (x): x is Record<string, any> => !!x && typeof x === "object",
      );
const txt = (v: unknown) => scalarText(v) || "";
function cents(v: unknown) {
  const n = nativeNumber(v);
  if (n === null || !Number.isFinite(n))
    throw Error("Original recorded amount is unavailable");
  return Math.round(Math.abs(n) * 100);
}
/** Supported source fiscal facts only. Missing unit/HSN/tax attribution stays blocked, never defaulted. */
export function tallyReturnBasis(
  payload: Record<string, any>,
  index: number,
  taxLedgers: {
    cgst?: string;
    sgst?: string;
    igst?: string;
    roundOff?: string;
  },
): ReturnBasis {
  const lines = nativeRows(
      payload["ALLINVENTORYENTRIES.LIST"] ?? payload["INVENTORYENTRIES.LIST"],
    ),
    l = lines[index];
  if (!l || lines.length !== 1)
    throw Error(
      "Historical Tally returns currently require one unambiguous source line with its recorded tax allocation",
    );
  const quantity = nativeNumber(l.BILLEDQTY),
    unit = txt(l.BILLEDQTY)
      .replace(/^\s*-?[\d,.]+\s*/, "")
      .trim(),
    hsn = txt(l.GSTOVRDHSNCODE) || txt(l.GSTHSNNAME) || txt(l.HSNCODE);
  if (!quantity || quantity <= 0 || !unit || !hsn)
    throw Error(
      "Original quantity, unit or HSN is unavailable; review genuine source evidence before returning",
    );
  const ledgers = nativeRows(
    payload["ALLLEDGERENTRIES.LIST"] ?? payload["LEDGERENTRIES.LIST"],
  );
  const total = (name?: string) =>
    !name
      ? null
      : ledgers
          .filter((x) => txt(x.LEDGERNAME) === name)
          .reduce((n, x) => n + cents(x.AMOUNT), 0);
  const exempt = ["Exempt", "Nil Rated", "Non-GST"].includes(
    txt(l.GSTOVRDNTAXABILITY),
  );
  if (!exempt && (!taxLedgers.cgst || !taxLedgers.sgst || !taxLedgers.igst))
    throw Error(
      "Verify the source tax ledger identities before deriving a credit",
    );
  const cgst = exempt ? 0 : total(taxLedgers.cgst)!,
    sgst = exempt ? 0 : total(taxLedgers.sgst)!,
    igst = exempt ? 0 : total(taxLedgers.igst)!,
    taxable = cents(l.AMOUNT);
  if (taxable <= 0 || (igst && (cgst || sgst)) || cgst !== sgst)
    throw Error("The original tax treatment needs explicit reconciliation");
  const party = txt(payload.PARTYLEDGERNAME),
    parties = ledgers.filter((x) => txt(x.LEDGERNAME) === party);
  if (
    parties.length !== 1 ||
    cents(parties[0].AMOUNT) !== taxable + cgst + sgst + igst
  )
    throw Error(
      "Original invoice charges, rounding or tax attribution need review; no guessed return was created",
    );
  if (
    !exempt &&
    cgst + sgst + igst === 0 &&
    !["Taxable", "Zero Rated"].includes(txt(l.GSTOVRDNTAXABILITY))
  )
    throw Error("An absent tax entry does not establish a zero tax rate");
  return {
    lineKey: `inventory:${index}`,
    itemName: txt(l.STOCKITEMNAME),
    itemSourceId: txt(l.STOCKITEMGUID) || null,
    nativeLineId: null,
    invoiceNumber: txt(payload.VOUCHERNUMBER),
    quantity,
    unit,
    hsn,
    taxableMinor: taxable,
    taxMinor: cgst + sgst + igst,
    gstRate: Math.round(((cgst + sgst + igst) / taxable) * 100 * 1e6) / 1e6,
    cgstMinor: cgst,
    sgstMinor: sgst,
    igstMinor: igst,
    nativeTaxId: null,
    taxability: txt(l.GSTOVRDNTAXABILITY) || "Taxable",
  };
}
export function zohoReturnBasis(
  payload: Record<string, any>,
  index: number,
): ReturnBasis {
  const l = payload.line_items?.[index];
  if (
    !l ||
    payload.currency_code !== "INR" ||
    !/^\d+$/.test(String(l.line_item_id || "")) ||
    !/^\d+$/.test(String(l.item_id || "")) ||
    !l.unit ||
    !l.hsn_or_sac ||
    !Number.isFinite(Number(l.quantity)) ||
    Number(l.quantity) <= 0
  )
    throw Error(
      "Original Zoho line identity, currency, unit or HSN is unavailable",
    );
  if (
    !Number.isFinite(Number(l.item_total)) ||
    !Number.isFinite(Number(l.tax_amount)) ||
    !Number.isFinite(Number(l.tax_percentage)) ||
    !/^\d+$/.test(String(l.tax_id || ""))
  )
    throw Error("Original Zoho taxable amount and tax identity require review");
  const taxableMinor = Math.round(Number(l.item_total) * 100),
    taxMinor = Math.round(Number(l.tax_amount) * 100);
  if (
    Math.abs(
      Math.round((taxableMinor * Number(l.tax_percentage)) / 100) - taxMinor,
    ) > 1 ||
    payload.is_inclusive_tax === true
  )
    throw Error(
      "Original inclusive tax or line rounding needs a supported explicit allocation",
    );
  return {
    lineKey: `line:${l.line_item_id}`,
    itemName: l.name || l.description || String(l.item_id),
    itemSourceId: String(l.item_id),
    nativeLineId: String(l.line_item_id),
    invoiceNumber: payload.invoice_number || payload.bill_number,
    quantity: Number(l.quantity),
    unit: String(l.unit),
    hsn: String(l.hsn_or_sac),
    taxableMinor,
    taxMinor,
    gstRate: Number(l.tax_percentage),
    cgstMinor: null,
    sgstMinor: null,
    igstMinor: null,
    nativeTaxId: String(l.tax_id),
  };
}
/** Cumulative paise allocation absorbs rounding on the final return, with no catalogue-price lookup. */
export function allocateReturn(
  basis: ReturnBasis,
  quantity: number,
  alreadyReturned: number,
) {
  if (
    !Number.isFinite(quantity) ||
    quantity <= 0 ||
    !Number.isFinite(alreadyReturned) ||
    alreadyReturned < 0 ||
    quantity + alreadyReturned > basis.quantity
  )
    throw Error(
      "Return quantity exceeds the verified original remaining quantity",
    );
  const allocate = (n: number | null) =>
    n === null
      ? null
      : Math.round((n * (alreadyReturned + quantity)) / basis.quantity) -
        Math.round((n * alreadyReturned) / basis.quantity);
  const taxableMinor = allocate(basis.taxableMinor)!,
    taxMinor = allocate(basis.taxMinor)!;
  return {
    quantity,
    taxableMinor,
    taxMinor,
    totalMinor: taxableMinor + taxMinor,
    cgstMinor: allocate(basis.cgstMinor),
    sgstMinor: allocate(basis.sgstMinor),
    igstMinor: allocate(basis.igstMinor),
  };
}
