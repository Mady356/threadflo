/** Bounded, data-only document protocol. No HTML, URLs, scripts or local paths. */
export type BridgeDocument = {
  version: 1;
  paper: "A4" | "A5";
  title: string;
  lines: string[];
  qr?: boolean[][];
};
export function validateDocument(value: unknown): BridgeDocument {
  const d = value as BridgeDocument;
  if (!d || d.version !== 1 || !["A4", "A5"].includes(d.paper) ||
      typeof d.title !== "string" || !d.title.trim() || d.title.length > 200 ||
      !Array.isArray(d.lines) || !d.lines.length || d.lines.length > 1200 ||
      d.lines.some(l => typeof l !== "string" || l.length > 2000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(l)) ||
      JSON.stringify(d).length > 200_000) throw Error("Invalid or oversized print document");
  if (d.qr && (!Array.isArray(d.qr) || d.qr.length < 21 || d.qr.length > 177 ||
      d.qr.some(row => !Array.isArray(row) || row.length !== d.qr!.length || row.some(v => typeof v !== "boolean"))))
    throw Error("Invalid document QR matrix");
  return { version: 1, paper: d.paper, title: d.title, lines: d.lines, ...(d.qr ? { qr: d.qr } : {}) };
}
