/** Keep the editable decimal string unchanged. Grouping is presentation only;
 * no parseFloat, currency rounding or amount inference takes place here. */
export function correctionPriceDisplay(value: string): string {
  if (!/^\d+(?:\.\d*)?$/.test(value)) return value;
  const [whole, fraction] = value.split(".");
  const digits = whole.replace(/^0+(?=\d)/, "");
  const final = digits.slice(-3);
  const leading = digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return (
    (leading ? leading + "," : "") +
    final +
    (fraction === undefined ? "" : "." + fraction)
  );
}
/** Accept a correctly grouped Indian/western pasted number as a complete
 * value. Invalid grouping remains invalid rather than silently becoming12. */
export function correctionPriceInput(value: string): string {
  const candidate = value.trim();
  return /^\d{1,2}(?:,\d{2})*,\d{3}(?:\.\d*)?$/.test(candidate) ||
    /^\d{1,3}(?:,\d{3})+(?:\.\d*)?$/.test(candidate)
    ? candidate.replaceAll(",", "")
    : candidate;
}
