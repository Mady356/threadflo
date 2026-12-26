import { validTaxDate } from "@/lib/tax/classification";
import { gstinState } from "@/lib/tax/gst";
import { quantityUnit } from "@/lib/threadflo/quantity-unit";
import { pinFits, stateName, validPin } from "./pins";
import { isService, type EwaySource } from "./source";

/** The portal's own file for making e-way bills in bulk. Nobody at the portal has confirmed this number to us:
 * see docs/integrations/eway-bill-file.md before switching this on for a shop. */
export const EWAY_FILE_VERSION = "1.0.0621";

export type EwayAnswers = {
  fromPin: string; fromPlace: string; toPin: string; toPlace: string;
  by: "vehicle" | "transporter" | "other";
  vehicle: string;
  transporterId: string; transporterName: string;
  mode: "" | "rail" | "air" | "ship"; receipt: string; receiptDate: string;
  /** Blank: the portal works it out from the two PINs. */
  distance: string;
};
export type EwayField = keyof EwayAnswers;
export type EwayProblem = { field?: EwayField; say: string };

const MODES = { rail: "2", air: "3", ship: "4" } as const;
const UNITS: Record<string, string> = {
  pcs: "PCS", nos: "NOS", "nos.": "NOS", no: "NOS", number: "NOS", m: "MTR", kg: "KGS", l: "LTR", set: "SET", g: "GMS", gm: "GMS", gms: "GMS", gram: "GMS", grams: "GMS", pair: "PRS", pairs: "PRS", prs: "PRS",
  dozen: "DOZ", dozens: "DOZ", doz: "DOZ", yard: "YDS", yards: "YDS", yd: "YDS", yds: "YDS", roll: "ROL", rolls: "ROL", box: "BOX", boxes: "BOX", bundle: "BDL", bundles: "BDL", bale: "BAL", bales: "BAL",
  pack: "PAC", packs: "PAC", packet: "PAC", packets: "PAC", bag: "BAG", bags: "BAG", sqm: "SQM", sqf: "SQF", sqft: "SQF",
};
const rupees = (paise: number) => Math.round(paise) / 100;
const day = (iso: string) => iso.split("-").reverse().join("/");
/** Letters, digits and the few signs the portal takes. An accent goes, a letter of another script becomes a space. */
const plain = (value: string) => value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9 #,./&()-]+/g, " ").replace(/\s+/g, " ").trim();
/** A town: letters only. */
const town = (value: string) => plain(value).replace(/[^A-Za-z -]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 50);
const readable = (value: string) => /[A-Za-z]/.test(plain(value));
/** Two lines of 120, cut between words. */
function addressLines(value: string) {
  const words = plain(value).split(" "), out = ["", ""]; let at = 0;
  for (const word of words) {
    const next = out[at] ? `${out[at]} ${word}` : word;
    if (next.length <= 120) out[at] = next;
    else if (at === 0) { at = 1; out[1] = word.slice(0, 120); }
    else break;
  }
  return out as [string, string];
}
export const cleanCode = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, "");
/** MH12AB1234, the BH series (22BH1234AA) and a temporary number (TM…). */
export const validVehicle = (value: string) => {
  const v = cleanCode(value);
  return v.length >= 7 && v.length <= 15 && (/^[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{3,4}$/.test(v) || /^\d{2}BH\d{4}[A-Z]{1,2}$/.test(v) || /^TM[A-Z0-9]{5,13}$/.test(v));
};
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

/** Everything the portal would turn the file down for, in words the shop can act on. Empty means the file can be made. */
export function ewayProblems(s: EwaySource, a: EwayAnswers, today: string): EwayProblem[] {
  const out: EwayProblem[] = [], add = (say: string, field?: EwayField) => out.push({ say, ...(field ? { field } : {}) }), fromState = gstinState(s.from.gstin);
  // The invoice itself. Nothing typed on this screen can put these right.
  if (!fromState) add("The shop’s GST number on this invoice is not valid.");
  if (s.to.gstin && !gstinState(s.to.gstin)) add("The customer’s GST number on this invoice is not valid.");
  if (!stateName(s.to.state)) add("This invoice has no delivery state.");
  if (!/^[A-Za-z0-9/-]{1,16}$/.test(s.invoice)) add(`The portal does not take the invoice number ${s.invoice}. It allows 16 letters, digits, / and -.`);
  if (!validTaxDate(s.date) || s.date > today) add("Check the invoice date.");
  else if (daysBetween(s.date, today) > 180) add("The portal only takes invoices from the last 180 days.");
  if (!readable(s.from.name) || !readable(s.from.address)) add("The portal reads English letters only. Write the shop’s name and address in English in its branch details.");
  if (!readable(s.to.name)) add("The portal reads English letters only, and the customer’s name on this invoice has none. Make this one on the portal.");
  if (!readable(s.to.address)) add("The portal reads English letters only, and the delivery address on this invoice has none. Make this one on the portal.");
  if (s.lines.length > 250) add("The portal takes up to 250 lines on one invoice.");
  if (s.lines.some((line) => !/^\d{4,8}$/.test(line.hsn) || !(line.quantity > 0))) add("An item on this invoice has no HSN code or quantity.");
  // What is asked here.
  const place = (pin: string, name: string, state: string, whose: string, pinField: EwayField, placeField: EwayField) => {
    if (!validPin(pin)) add(`Enter the 6-digit PIN code ${whose}.`, pinField);
    else if (state && !pinFits(pin, state)) add(`${pin} is not a ${stateName(state)} PIN code.`, pinField);
    if (!/[A-Za-z]{2}/.test(town(name))) add(`Enter the town ${whose}.`, placeField);
  };
  place(a.fromPin, a.fromPlace, fromState, "the goods leave from", "fromPin", "fromPlace");
  place(a.toPin, a.toPlace, s.to.state, "they are going to", "toPin", "toPlace");
  if (a.by === "vehicle" && !validVehicle(a.vehicle)) add("Enter the vehicle number, like GJ05AB1234.", "vehicle");
  if (a.by === "transporter") {
    const id = cleanCode(a.transporterId);
    if (!/^\d{2}[0-9A-Z]{13}$/.test(id)) add("Enter the transporter’s 15-character GST number or transporter ID.", "transporterId");
    else if (id === s.from.gstin || id === s.to.gstin) add("That is the shop’s or the customer’s own GST number.", "transporterId");
  }
  if (a.by === "other") {
    if (!a.mode) add("Choose train, air or ship.", "mode");
    if (!/^[A-Za-z0-9/-]{1,15}$/.test(a.receipt.trim())) add("Enter the transport receipt number: up to 15 letters, digits, / and -.", "receipt");
    if (!validTaxDate(a.receiptDate) || a.receiptDate > today || a.receiptDate < s.date) add("Enter the date on the transport receipt. It cannot be before the invoice.", "receiptDate");
  }
  if (a.distance.trim()) {
    const km = Number(a.distance), same = a.fromPin === a.toPin;
    if (!Number.isInteger(km) || km < 1 || km >= 4000) add("Enter the distance in whole kilometres, below 4,000.", "distance");
    else if (same && km > 100) add("Both PIN codes are the same, so the distance can be at most 100 km.", "distance");
  } else if (validPin(a.fromPin) && a.fromPin === a.toPin) add("Both PIN codes are the same, so enter the distance in kilometres.", "distance");
  return out;
}

/** One invoice as the portal's bulk file. Call only when ewayProblems is empty. */
export function ewayFile(s: EwaySource, a: EwayAnswers) {
  const goods = s.lines.filter((line) => !isService(line.hsn)), sum = (key: "taxable" | "cgst" | "sgst" | "igst") => goods.reduce((total, line) => total + line[key], 0);
  const taxable = sum("taxable"), cgst = sum("cgst"), sgst = sum("sgst"), igst = sum("igst"), fromState = Number(gstinState(s.from.gstin)), toState = Number(s.to.state);
  const [fromAddr1, fromAddr2] = addressLines(s.from.address), [toAddr1, toAddr2] = addressLines(s.to.address);
  const main = goods.reduce((most, line) => (line.taxable > most.taxable ? line : most), goods[0]);
  const other = a.by === "other" && a.mode, vehicle = a.by === "vehicle" ? cleanCode(a.vehicle) : "";
  const bill = {
    userGstin: s.from.gstin, supplyType: "O", subSupplyType: 1, subSupplyDesc: "", docType: "INV", docNo: s.invoice, docDate: day(s.date), transType: 1,
    fromGstin: s.from.gstin, fromTrdName: plain(s.from.name).slice(0, 100), fromAddr1, fromAddr2, fromPlace: town(a.fromPlace), fromPincode: Number(a.fromPin), fromStateCode: fromState, actualFromStateCode: fromState,
    toGstin: s.to.gstin || "URP", toTrdName: plain(s.to.name).slice(0, 100), toAddr1, toAddr2, toPlace: town(a.toPlace), toPincode: Number(a.toPin), toStateCode: toState, actualToStateCode: toState,
    totalValue: rupees(taxable), cgstValue: rupees(cgst), sgstValue: rupees(sgst), igstValue: rupees(igst), cessValue: 0, TotNonAdvolVal: 0,
    // Rounding, and any service on the same invoice, so the total is the one printed on it.
    OthValue: rupees(s.payable - taxable - cgst - sgst - igst), totInvValue: rupees(s.payable),
    // The portal wants all three blank when a transporter will add the vehicle.
    transMode: other ? MODES[other] : vehicle ? "1" : "", transDistance: Number(a.distance) || 0,
    transporterName: a.by === "transporter" ? plain(a.transporterName).slice(0, 100) : "", transporterId: a.by === "transporter" ? cleanCode(a.transporterId) : "",
    transDocNo: other ? a.receipt.trim() : "", transDocDate: other ? day(a.receiptDate) : "", vehicleNo: vehicle, vehicleType: vehicle ? "R" : "",
    mainHsnCode: Number(main.hsn),
    itemList: goods.map((line, i) => ({
      itemNo: i + 1, productName: plain(line.name).slice(0, 100) || `Item ${i + 1}`, productDesc: plain(line.name).slice(0, 100) || `Item ${i + 1}`, hsnCode: Number(line.hsn), quantity: Math.round(line.quantity * 1000) / 1000,
      qtyUnit: UNITS[quantityUnit(line.unit)] ?? "OTH", taxableAmount: rupees(line.taxable),
      sgstRate: line.igst ? 0 : line.rate / 2, cgstRate: line.igst ? 0 : line.rate / 2, igstRate: line.igst ? line.rate : 0, cessRate: 0, cessNonAdvol: 0,
    })),
  };
  return { version: EWAY_FILE_VERSION, billLists: [bill] };
}
export const ewayFileName = (invoice: string) => `eway-${invoice.replace(/[^A-Za-z0-9]+/g, "-")}.json`;
