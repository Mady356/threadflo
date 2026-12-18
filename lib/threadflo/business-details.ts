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
  revision: number;
};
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
  return validateContactGst(
    profile.gstStatus,
    profile.gstin.trim().toUpperCase(),
    profile.state,
    retainedGstin,
  );
}
