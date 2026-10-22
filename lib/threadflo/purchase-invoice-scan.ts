import type { CaptureTarget } from "@/lib/server/smart-capture";
import { invoiceFiles } from "@/lib/smart-capture/invoice-files";
import { validateQuad, type Quad } from "@/lib/smart-capture/scanner";
import {
  transactPurchasePhotos,
  type InvoiceScan,
  type InvoiceScanPage,
  type PurchasePhoto,
} from "./purchase-photo-outbox";

/** A page the camera (or the in-camera upload control) wants to retain. */
export type ScanCapture = Pick<InvoiceScanPage, "corners" | "method" | "width" | "height" | "automatic"> & { file: File };
export type ScanPageRow = { rowId: string; file: File; page: InvoiceScanPage };
export type ScanSession = { id: string; revision: number; startedAt: number; pages: ScanPageRow[] };
type Transact = typeof transactPurchasePhotos;
type SessionRow = PurchasePhoto & { invoiceScan: Extract<InvoiceScan, { role: "session" }> };
type PageRow = PurchasePhoto & { file: File; invoiceScan: Extract<InvoiceScan, { role: "page" }> };
type Clock = { id: () => string; now: () => number };
const system: Clock = { id: () => crypto.randomUUID(), now: () => Date.now() };
const MAX_PAGES = 8, MAX_FILE = 25 * 1024 * 1024, MAX_TOTAL = 50 * 1024 * 1024;

const isSession = (row: PurchasePhoto): row is SessionRow => row.invoiceScan?.role === "session";
const isPage = (row: PurchasePhoto): row is PageRow => row.invoiceScan?.role === "page" && Boolean(row.file);
/** The one open (not yet Done) scan for this exact purchase draft scope. */
function openSession(rows: PurchasePhoto[]) {
  return rows.filter(isSession).filter((row) => !row.invoiceScan.finalized).sort((a, b) => b.invoiceScan.startedAt - a.invoiceScan.startedAt)[0] || null;
}
function sessionState(session: SessionRow, rows: PurchasePhoto[]): ScanSession {
  const pages = new Map(rows.filter(isPage).filter((row) => row.invoiceScan.session === session.id).map((row) => [row.id, row]));
  return {
    id: session.id,
    revision: session.invoiceScan.revision,
    startedAt: session.invoiceScan.startedAt,
    // Order lives on the session row; a page row alone never decides the selection.
    pages: session.invoiceScan.order.flatMap((id) => {
      const row = pages.get(id);
      return row ? [{ rowId: row.id, file: row.file, page: row.invoiceScan.page }] : [];
    }),
  };
}
export function scanSessionFrom(rows: PurchasePhoto[]): ScanSession | null {
  const session = openSession(rows);
  return session ? sessionState(session, rows) : null;
}
/** Apply one change to the open session inside a single outbox transaction. */
function change(
  transact: Transact,
  scope: string,
  edit: (session: SessionRow, rows: PurchasePhoto[]) => { session: SessionRow; put?: PurchasePhoto[]; remove?: string[] },
  create?: () => SessionRow,
) {
  return transact(scope, (rows) => {
    const existing = openSession(rows) || create?.();
    if (!existing) throw Error("This scan is no longer open. Reopen the camera.");
    const next = edit(existing, rows);
    const merged = new Map(rows.map((row) => [row.id, row]));
    [next.session, ...(next.put || [])].forEach((row) => merged.set(row.id, row));
    next.remove?.forEach((id) => merged.delete(id));
    return { put: [next.session, ...(next.put || [])], remove: next.remove, result: sessionState(next.session, [...merged.values()]) };
  });
}
function bump(session: SessionRow, order: string[], event: SessionRow["invoiceScan"]["history"][number]["event"], page: InvoiceScanPage, at: number): SessionRow {
  return { ...session, invoiceScan: { ...session.invoiceScan, order, revision: session.invoiceScan.revision + 1, history: [...session.invoiceScan.history, { at, event, pageId: page.pageId, version: page.version }].slice(-80) } };
}
function pageRows(session: SessionRow, rows: PurchasePhoto[]) {
  return new Map(rows.filter(isPage).filter((row) => row.invoiceScan.session === session.id).map((row) => [row.id, row]));
}

/** Retain one page durably before the camera treats it as captured. `replace` keeps
 * the logical page identity (retake) and records a new version in the same position. */
export async function retainScanPage(scope: string, target: CaptureTarget, capture: ScanCapture, replace?: string, transact: Transact = transactPurchasePhotos, clock: Clock = system) {
  if (!capture.file.size || capture.file.size > MAX_FILE) throw Error("This page is empty or larger than 25 MB. Retake it.");
  if (capture.corners) validateQuad(capture.corners);
  return change(transact, scope, (session, rows) => {
    const pages = pageRows(session, rows), order = [...session.invoiceScan.order], at = clock.now(), rowId = clock.id();
    const old = replace ? pages.get(replace) : undefined;
    if (replace && (!old || !order.includes(replace))) throw Error("That page is no longer in this scan.");
    if (!old && order.length >= MAX_PAGES) throw Error("Eight pages is the most one invoice can hold. Tap Done to read them.");
    const total = order.reduce((n, id) => n + (id === replace ? 0 : pages.get(id)?.file.size || 0), 0) + capture.file.size;
    if (total > MAX_TOTAL) throw Error("These pages together exceed 50 MB. Tap Done, or retake a page.");
    const { file, ...details } = capture;
    const page: InvoiceScanPage = { ...details, pageId: old?.invoiceScan.page.pageId || clock.id(), version: old ? old.invoiceScan.page.version + 1 : 1, capturedAt: at };
    if (old) order[order.indexOf(old.id)] = rowId;
    else order.push(rowId);
    const row: PageRow = { id: rowId, scope, lineId: "__invoice_scan__", createdAt: at, target: session.target, file, status: "pending", invoiceScan: { role: "page", session: session.id, page, active: true } };
    // The superseded version stays on the device until Done; nothing is overwritten.
    return { session: bump(session, order, old ? "retake" : "add", page, at), put: old ? [row, { ...old, invoiceScan: { ...old.invoiceScan, active: false } }] : [row] };
  }, () => {
    const at = clock.now(), id = clock.id();
    return { id, scope, lineId: "__invoice_scan__", createdAt: at, target, status: "pending", invoiceScan: { role: "session", session: id, order: [], revision: 0, startedAt: at, finalized: false, history: [] } };
  });
}
export function removeScanPage(scope: string, rowId: string, transact: Transact = transactPurchasePhotos, clock: Clock = system) {
  return change(transact, scope, (session, rows) => {
    const row = pageRows(session, rows).get(rowId);
    if (!row || !session.invoiceScan.order.includes(rowId)) throw Error("That page is no longer in this scan.");
    return { session: bump(session, session.invoiceScan.order.filter((id) => id !== rowId), "remove", row.invoiceScan.page, clock.now()), put: [{ ...row, invoiceScan: { ...row.invoiceScan, active: false } }] };
  });
}
export function moveScanPage(scope: string, rowId: string, delta: -1 | 1, transact: Transact = transactPurchasePhotos, clock: Clock = system) {
  return change(transact, scope, (session, rows) => {
    const order = [...session.invoiceScan.order], from = order.indexOf(rowId), to = from + delta, row = pageRows(session, rows).get(rowId);
    if (from < 0 || !row) throw Error("That page is no longer in this scan.");
    if (to < 0 || to >= order.length) return { session };
    [order[from], order[to]] = [order[to], order[from]];
    return { session: bump(session, order, "move", row.invoiceScan.page, clock.now()) };
  });
}
/** Manual corners for a not-yet-uploaded page. Bytes are unchanged, so the version is too. */
export async function setScanCorners(scope: string, rowId: string, corners: Quad, transact: Transact = transactPurchasePhotos, clock: Clock = system) {
  validateQuad(corners);
  return change(transact, scope, (session, rows) => {
    const row = pageRows(session, rows).get(rowId);
    if (!row || !session.invoiceScan.order.includes(rowId)) throw Error("That page is no longer in this scan.");
    const page = { ...row.invoiceScan.page, corners };
    return { session: bump(session, session.invoiceScan.order, "corners", page, clock.now()), put: [{ ...row, invoiceScan: { ...row.invoiceScan, page } }] };
  });
}
/** Done: turn the open session into the ordinary invoice outbox row, atomically and once.
 * The session id becomes the upload/reservation identity, so repeated taps, tabs or
 * reloads resolve to the same row instead of a second ingestion. */
export function finalizeScanSession(scope: string, sessionId: string, transact: Transact = transactPurchasePhotos, clock: Clock = system) {
  return transact<PurchasePhoto>(scope, (rows) => {
    const session = rows.find((row) => row.id === sessionId);
    if (!session) throw Error("These pages are no longer on this device. Reopen the camera.");
    if (!isSession(session) || session.invoiceScan.finalized) return { result: session };
    const pages = sessionState(session, rows).pages;
    if (!pages.length) throw Error("Capture at least one page before reading the invoice.");
    const files = invoiceFiles(pages.map(({ file }, i) => new File([file], `invoice-page-${i + 1}.${file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg"}`, { type: file.type, lastModified: file.lastModified })));
    const row: PurchasePhoto = { ...session, lineId: "__invoice__", createdAt: clock.now(), invoiceFiles: files, invoiceScanPages: pages.map((p) => p.page), status: "pending", error: undefined, invoiceScan: { ...session.invoiceScan, finalized: true } };
    // Page files now live on the upload row; superseded local versions are released.
    return { put: [row], remove: rows.filter(isPage).filter((p) => p.invoiceScan.session === session.id).map((p) => p.id), result: row };
  });
}
