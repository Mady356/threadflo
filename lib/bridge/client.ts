/**
 * Browser helpers for the main Threadflo app. Threadflo decides what to print
 * or post; Bridge executes it on the right computer. These calls work from
 * app.threadflo.in (same deployment, same session) and never talk to printers
 * or ERPs directly.
 */

import type { LabelRow } from "./types";

export type BridgePrintRequest = {
  /** Required: a stable key for this request (e.g. `purchase:${id}:labels`) so retries never print twice. */
  idempotencyKey: string;
  labels: LabelRow[];
  title?: string;
  templateKind?: "product" | "carton" | "price" | "custom";
  templateId?: string;
  printerId?: string;
  entityType?: string;
  entityId?: string;
  requestedFrom?: "threadflo_web" | "threadflo_mobile";
};

export type BridgeResult<T> = { ok: true; data: T } | { ok: false; error: string; code?: string };

async function call<T>(url: string, init?: RequestInit): Promise<BridgeResult<T>> {
  try {
    const res = await fetch(url, { credentials: "same-origin", headers: { "content-type": "application/json" }, ...init });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: (data as { error?: string }).error || "Bridge couldn't take this right now.", code: (data as { code?: string }).code };
    return { ok: true, data: data as T };
  } catch {
    return { ok: false, error: "No connection. Try again when you're back online.", code: "offline" };
  }
}

export function requestBridgePrint(input: BridgePrintRequest) {
  return call<{ id: string; status: string; quantity: number; duplicate: boolean }>("/api/bridge/print-jobs", { method: "POST", body: JSON.stringify(input) });
}

export function postToAccounting(kind: "sale" | "purchase" | "sales_return" | "purchase_return", voucher: unknown, connectionId?: string) {
  return call<{ jobId: string; status: string }>("/api/bridge/erp/post", { method: "POST", body: JSON.stringify({ kind, voucher, connectionId }) });
}

export function getBridgeStatus() {
  return call<{ online: boolean; printers: { total: number; online: number }; erp: { name: string; status: string; label: string; lastSyncAt: string | null } | null; attention: number }>("/api/bridge/status");
}
