/**
 * Request handling for the operator-only PIN lookup preview. Pure apart from
 * the injected authorisation and directory loader, so it can be tested
 * without a session or network.
 */
import { parseOrderPinCsv, resolveOrderPins, type OrderPinRow, type PinDirectory } from "./india-pin";

export const MAX_PREVIEW_ROWS = 2000;

type Deps = { authorize: () => Promise<boolean>; loadDirectory: () => Promise<PinDirectory>; loadDemoOrders: () => Promise<string> };

function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
}

function parseRows(body: unknown): OrderPinRow[] {
  if (body && typeof body === "object" && "csv" in body && typeof (body as { csv: unknown }).csv === "string") {
    return parseOrderPinCsv((body as { csv: string }).csv);
  }
  if (body && typeof body === "object" && Array.isArray((body as { rows?: unknown }).rows)) {
    return (body as { rows: Record<string, unknown>[] }).rows.map((r, i) => {
      const orders = Number(r.orders);
      if (!Number.isInteger(orders) || orders < 0) throw new Error(`Row ${i + 1}: orders must be a whole number ≥ 0.`);
      return { pin: String(r.pin ?? ""), orders, claimedCity: r.claimedCity ? String(r.claimedCity) : undefined, claimedState: r.claimedState ? String(r.claimedState) : undefined };
    });
  }
  throw new Error("Send {\"csv\": \"pin,orders,claimed_city,claimed_state\\n…\"} or {\"rows\": [{\"pin\", \"orders\"}]}.");
}

export async function handlePinLookup(request: Request, deps: Deps) {
  if (!await deps.authorize()) return json({ error: "Not found" }, 404);
  const directory = await deps.loadDirectory();
  const meta = { source: directory.source, coverage: directory.coverage, importReport: directory.report };
  if (request.method === "GET") {
    return json({ ...resolveOrderPins(directory, parseOrderPinCsv(await deps.loadDemoOrders())), ...meta, demo: true });
  }
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return json({ error: "Origin mismatch" }, 403);
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") return json({ error: "Expected application/json" }, 415);
  let rows: OrderPinRow[];
  try { rows = parseRows(await request.json()); }
  catch (error) { return json({ error: error instanceof Error ? error.message : "Could not read the order sample." }, 400); }
  if (rows.length > MAX_PREVIEW_ROWS) return json({ error: `Preview accepts up to ${MAX_PREVIEW_ROWS} rows.` }, 413);
  return json({ ...resolveOrderPins(directory, rows), ...meta, demo: false });
}
