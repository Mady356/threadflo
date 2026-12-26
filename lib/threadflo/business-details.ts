import type { TurnoverAnswer } from "@/lib/tax/compliance";
import { validateContactGst, type ContactGstStatus } from "./contact-gst";
export type RegistrationKind = "regular" | "composition";
export type BusinessProfile = {
  entity: string;
  businessName: string;
  legalName: string;
  address: string;
  state: string;
  gstStatus: ContactGstStatus;
  gstin: string;
  defaultGodown: string;
  registrationKind?: RegistrationKind | null;
  registrationReviewedOn?: string | null;
  reviewRegistration?: RegistrationKind | "";
  /** The saved answer about turnover above ₹5 crore, with the last year it covers. */
  turnover?: TurnoverAnswer | null;
  /** The answer being given now, and the last closed year the question named. */
  turnoverAnswer?: "yes" | "no" | "";
  turnoverThrough?: number;
  revision: number;
};
/** Only a regular registration is asked: the answer decides e-invoices and code length on its tax invoices.
 * An earlier review counts only while the GSTIN is still the one it was given for. */
export const asksTurnover = (profile: BusinessProfile, savedGstin: string) => profile.gstStatus === "Registered" && Boolean(profile.gstin.trim())
  && (profile.reviewRegistration || (profile.gstin.trim().toUpperCase() === savedGstin ? profile.registrationKind : "")) === "regular";
export function businessProfileIssue(
  profile: BusinessProfile,
  retainedGstin = "",
) {
  if (!profile.businessName.trim() || profile.businessName.length > 150)
    return "Enter a business name of up to 150 characters.";
  if (profile.legalName.length > 240 || profile.address.length > 500)
    return "Keep the legal name and address within their field limits.";
  if (profile.reviewRegistration && (
    !["regular", "composition"].includes(profile.reviewRegistration) || profile.gstStatus !== "Registered"
    || !profile.gstin.trim() || !profile.address.trim()
  )) return "Save the registered GSTIN and billing address to review the branch registration.";
  if (profile.turnoverAnswer && !(["yes", "no"].includes(profile.turnoverAnswer) && asksTurnover(profile, retainedGstin)))
    return "Review the regular GST registration before answering about turnover.";
  return validateContactGst(
    profile.gstStatus,
    profile.gstin.trim().toUpperCase(),
    profile.state,
    retainedGstin,
  );
}
