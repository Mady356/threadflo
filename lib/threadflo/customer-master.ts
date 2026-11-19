import { optionalCustomerPhone } from "./customer-details";
import { gstinState } from "@/lib/tax/gst";
import { gstStates } from "@/lib/tax/states";
export const customerUUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type CustomerContact = {
  id: string;
  name: string;
  phone: string;
  type: "Retail" | "Wholesale";
  contactNote: string;
  address: string;
  gstin: string;
  state: string;
  code: string;
  revision: number;
};
export type CustomerFields = Omit<CustomerContact, "id" | "revision" | "code">;

/** One validation contract for Sales and More; blank phones remain valid. */
export function customerFields(value: Record<string, unknown>): CustomerFields {
  const text = (key: string, max: number) => {
    if (value[key] !== undefined && typeof value[key] !== "string")
      throw Error(`Check customer ${key}.`);
    const result = String(value[key] || "").trim();
    if (result.length > max) throw Error(`Customer ${key} is too long.`);
    return result;
  };
  const name = text("name", 150),
    phone = optionalCustomerPhone(value.phone),
    type = value.type === undefined ? "Retail" : value.type,
    contactNote = text("contactNote", 500),
    address = text("address", 1000),
    gstin = text("gstin", 15).toUpperCase(),
    state = text("state", 2);
  if (!name || !["Retail", "Wholesale"].includes(String(type)))
    throw Error("Enter a name and choose a customer type.");
  if (
    (state && !gstStates[state]) ||
    (gstin && (!gstinState(gstin) || (state && gstinState(gstin) !== state)))
  )
    throw Error(
      "Check the GSTIN and state. They must refer to the same state.",
    );
  return {
    name,
    phone,
    type: type as CustomerFields["type"],
    contactNote,
    address,
    gstin,
    state: state || (gstin ? gstinState(gstin)! : ""),
  };
}
