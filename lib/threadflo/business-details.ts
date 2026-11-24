import { validateContactGst, type ContactGstStatus } from "./contact-gst";
export type BusinessProfile = {
  entity: string;
  businessName: string;
  legalName: string;
  address: string;
  state: string;
  gstStatus: ContactGstStatus;
  gstin: string;
  defaultGodown: string;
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
  return validateContactGst(
    profile.gstStatus,
    profile.gstin.trim().toUpperCase(),
    profile.state,
    retainedGstin,
  );
}
