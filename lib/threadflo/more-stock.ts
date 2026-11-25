export type LocationStockRow = {
  id: string;
  title: string;
  family: string;
  design: string;
  design_code: string;
  code: string;
  colour: string | null;
  size: string | null;
  unit: string;
  available: number;
};
export type MovementRow = {
  id: string;
  product_id: string;
  title: string;
  code: string;
  colour: string | null;
  size: string | null;
  unit: string;
  movement_type: string;
  quantity: number;
  signed_quantity: number | null;
  from_location_id: string | null;
  to_location_id: string | null;
  from_name: string | null;
  to_name: string | null;
  created_at: string;
  actor_id: string | null;
  source_id: string | null;
  reference: string | null;
  href: string | null;
  worker: string | null;
};
export const movementLabels: Record<string, string> = {
  inward: "Purchase",
  sale: "Sale",
  job_issue: "Work issued",
  job_receive: "Work received",
  transfer: "Transfer",
  return: "Return",
  adjustment: "Correction",
  write_off: "Write off",
  alteration_send: "Alteration sent",
  alteration_receive: "Alteration received",
  inter_entity_sale: "Branch sale",
};
export function movementPlace(row: MovementRow) {
  if (row.movement_type === "job_issue" && row.worker)
    return [row.from_name, row.worker].filter(Boolean).join(" → ");
  if (row.movement_type === "job_receive" && row.worker)
    return [row.worker, row.to_name].filter(Boolean).join(" → ");
  return (
    [row.from_name, row.to_name].filter(Boolean).join(" → ") ||
    "Location not recorded"
  );
}
export function movementQuantity(row: MovementRow) {
  if (row.signed_quantity === null)
    return `−${Math.abs(row.quantity)} / +${Math.abs(row.quantity)} ${row.unit}`;
  return `${row.signed_quantity > 0 ? "+" : row.signed_quantity < 0 ? "−" : ""}${Math.abs(row.signed_quantity)} ${row.unit}`;
}
export function safeMoreReturn(value: string | null, fallback: string) {
  if (!value) return fallback;
  try {
    const url = new URL(value, "https://threadflo.invalid");
    return url.origin === "https://threadflo.invalid" &&
      /^\/more(?:\/|$)/.test(url.pathname)
      ? url.pathname + url.search
      : fallback;
  } catch {
    return fallback;
  }
}
