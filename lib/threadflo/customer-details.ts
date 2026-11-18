/** Accept local Indian mobile numbers and their +91 / 0091 forms. */
export function customerMobile(value: unknown): string | null {
  let digits = String(value ?? "").replace(/[\s()+-]/g, "");
  if (digits.startsWith("0091") && digits.length === 14) digits = digits.slice(4);
  if (digits.startsWith("91") && digits.length === 12) digits = digits.slice(2);
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

/** Blank is optional; a supplied phone must still be valid and normalized. */
export function optionalCustomerPhone(value: unknown): string {
  if (value == null || String(value).trim() === '') return '';
  const phone = customerMobile(value);
  if (!phone) throw Error('Enter a valid 10-digit mobile number or leave it blank.');
  return phone;
}

/** Quote PostgREST grammar and escape SQL LIKE metacharacters separately. */
export function customerSearchPattern(value: string): string {
  const literal = value.replace(/[\\%_]/g, (c) => `\\${c}`);
  return `"%${literal.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}%"`;
}
