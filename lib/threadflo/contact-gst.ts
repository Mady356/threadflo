import { gstinState } from "@/lib/tax/gst";
import { gstStates } from "@/lib/tax/states";
export type ContactGstStatus = "Not set" | "Registered" | "Unregistered";
export function contactGstStatus(
  metadata?: Record<string, unknown> | null,
): ContactGstStatus {
  return metadata?.gstRegistration === "Registered" ||
    metadata?.gstRegistration === "Unregistered"
    ? metadata.gstRegistration
    : "Not set";
}
export function validateContactGst(
  status: unknown,
  gstin: string,
  state: string,
  retainedGstin = "",
) {
  if (!["Not set", "Registered", "Unregistered"].includes(String(status)))
    return "Choose a GST status.";
  if (state && !gstStates[state]) return "Choose a valid state.";
  if (status === "Registered" && !gstin)
    return "Registered suppliers require a GSTIN.";
  // Unreviewed legacy text can be retained without certifying or silently fixing it.
  if (status === "Not set" && gstin && gstin === retainedGstin) return "";
  if (gstin && (!gstinState(gstin) || (state && gstinState(gstin) !== state)))
    return "Check the GSTIN and supplier state.";
  if (
    gstin &&
    status !== "Registered" &&
    !(status === "Not set" && gstin === retainedGstin)
  )
    return "Choose Registered to enter a GSTIN.";
  return "";
}
