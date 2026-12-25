/** Display only. A Sales Order or Production Order made before short numbers
 * exists as "SO/" or "PRD/" plus 32 characters. Screens show the prefix, a
 * dash and its last six characters; the full
 * reference stays on the record and still works in search and on documents. */
export function shortRefs(text: string | null | undefined): string {
  return String(text ?? "").replace(
    /\b(SO|PRD)\/[0-9A-F]{26}([0-9A-F]{6})\b/g,
    "$1-$2",
  );
}
