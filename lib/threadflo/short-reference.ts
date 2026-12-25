/** Display only. A Sales Order made before short numbers exists as "SO/" plus
 * 32 characters. Screens show "SO-" and its last six characters; the full
 * reference stays on the record and still works in search and on documents. */
export function shortRefs(text: string | null | undefined): string {
  return String(text ?? "").replace(
    /\bSO\/[0-9A-F]{26}([0-9A-F]{6})\b/g,
    "SO-$1",
  );
}
