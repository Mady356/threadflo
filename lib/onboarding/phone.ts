const COUNTRY_CODES = ["91", "1", "971", "44", "65", "61"] as const;

export const ONBOARDING_COUNTRIES = [
  { code: "91", label: "India +91" },
  { code: "1", label: "US / Canada +1" },
  { code: "971", label: "UAE +971" },
  { code: "44", label: "UK +44" },
  { code: "65", label: "Singapore +65" },
  { code: "61", label: "Australia +61" },
] as const;

export function toE164(countryCode: string, nationalNumber: string): string | null {
  const cc = countryCode.replace(/\D/g, "");
  if (!COUNTRY_CODES.includes(cc as (typeof COUNTRY_CODES)[number])) return null;
  let digits = nationalNumber.replace(/\D/g, "");
  if (digits.startsWith(cc) && digits.length > cc.length + 6) digits = digits.slice(cc.length);
  if (cc === "91") {
    if (digits.startsWith("0")) digits = digits.slice(1);
    if (!/^[6-9]\d{9}$/.test(digits)) return null;
    return `+91${digits}`;
  }
  if (digits.length < 6 || digits.length > 12) return null;
  return `+${cc}${digits}`;
}

export function maskPhone(e164: string) {
  const digits = e164.replace(/\D/g, "");
  const tail = digits.slice(-4);
  return `+${digits.slice(0, Math.min(3, digits.length - 4))} •••• ${tail}`;
}

export function phonesMatch(left: string | null | undefined, right: string | null | undefined) {
  if (!left || !right) return false;
  return left.replace(/\D/g, "") === right.replace(/\D/g, "");
}
