/** The short code on a piece's label: TF and six characters, none that people mix up. See piece_codes in the database. */
const SHORT = /^TF[ACDEFGHJKMNPQRTUVWXY34679]{6}$/;
export const shortPieceCode = (value: string) => { const code = value.trim().toUpperCase(); return SHORT.test(code) ? code : null; };

const known = new Map<string, string>();
/** The piece's permanent code when `value` is a short one; otherwise `value` unchanged, so every other code works as before. */
export async function fullPieceCode(value: string, signal?: AbortSignal, http: typeof fetch = fetch): Promise<string> {
  const code = shortPieceCode(value);
  if (!code) return value;
  if (known.has(code)) return known.get(code)!;
  const response = await http(`/api/scanner/piece?code=${code}`, { cache: "no-store", signal });
  if (response.status === 404) return value; // not a piece of this business: let the ordinary search say so
  const body = await response.json().catch(() => ({})) as { barcode?: string };
  if (!response.ok || !body.barcode) throw Error("Could not check the code. Check your connection and try again.");
  known.set(code, body.barcode); // a code never moves to another piece
  return body.barcode;
}
/** Another person or business on the same device must ask the server again. */
export const forgetPieceCodes = () => known.clear();
