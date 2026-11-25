import type { ProductionOrder } from "./orders";

/** Contextual Back is restricted to an ordinary Sales view of a real source.
 * It is not an arbitrary redirect or an entry to hidden record actions. */
export function productionDetailReturnPath(
  value: string,
  order: Pick<ProductionOrder, "sourceOrderId" | "sourceAllocations">,
  entity: string,
): string | null {
  if (
    !value.startsWith("/") ||
    value.startsWith("//") ||
    /[\\\u0000]/.test(value)
  )
    return null;
  try {
    const url = new URL(value, "https://threadflo.invalid"),
      sources = [
        order.sourceOrderId,
        ...(order.sourceAllocations || []).map((row) => row.orderId),
      ];
    if (url.origin !== "https://threadflo.invalid" || url.hash) return null;
    // More record navigation (PR #33): the originating Production record of this order.
    if (/^\/more\/production\/source\/order\/[^/]+$/.test(url.pathname))
      return !url.search ? url.pathname : null;
    if (
      !["/sales/orders", "/sales/orders/fulfilment"].includes(url.pathname) ||
      url.searchParams.getAll("id").length !== 1 ||
      !url.searchParams.get("id") ||
      !sources.includes(url.searchParams.get("id") || "") ||
      url.searchParams.getAll("entity").length > 1 ||
      (url.searchParams.has("entity") &&
        url.searchParams.get("entity") !== entity) ||
      [...url.searchParams.keys()].some(
        (key) => !["id", "entity"].includes(key),
      )
    )
      return null;
    return url.pathname + url.search;
  } catch {
    return null;
  }
}

/** Canonical C01 entry for an existing Production Order (O28/O43 "Edit ›").
 * Back returns to the originating Sales view only when that Sales Order is one
 * of the order's own sources; otherwise C01 returns to Production. */
export function productionDetailHref(
  order: Pick<ProductionOrder, "id" | "sourceOrderId" | "sourceAllocations">,
  entity: string,
  originSalesOrder = "",
  fulfilment = false,
): string {
  const params = new URLSearchParams({ section: "orders", entity, order: order.id }),
    origin = originSalesOrder
      ? `${fulfilment ? "/sales/orders/fulfilment" : "/sales/orders"}?id=${encodeURIComponent(originSalesOrder)}`
      : "";
  if (origin && productionDetailReturnPath(origin, order, entity)) params.set("returnTo", origin);
  return `/production?${params}`;
}
