/** Display only. Orders, jobs, receipts and staff codes made before short
 * numbers exist as a prefix plus a long random code ("SO/" and 32 characters,
 * "JI/" and 16, "EMP-" and 12). Screens show the prefix, a dash and the last
 * six characters; the full reference stays on the record and still works in
 * search and on documents. */
export function shortRefs(text: string | null | undefined): string {
  return String(text ?? "")
    .replace(/\b(SO|PRD|JR)\/[0-9A-F]{26}([0-9A-F]{6})\b/g, "$1-$2")
    .replace(/\bJI\/[0-9A-F]{10}([0-9A-F]{6})\b/g, "JI-$1")
    .replace(/\bEMP-[0-9A-F]{6}([0-9A-F]{6})\b/g, "EMP-$1");
}
