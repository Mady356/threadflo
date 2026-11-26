/** Source evidence, not Item Master imagery and never an inference request. */
export type OrderAttachment = {
  id: string;
  kind: "photo" | "voice" | "video" | "measurement";
  name: string;
  mime: string;
  size: number;
};
export const orderAttachmentMime = {
  photo: ["image/jpeg", "image/png", "image/webp"],
  measurement: ["image/jpeg", "image/png", "image/webp", "application/pdf"],
  voice: ["audio/mpeg", "audio/mp4", "audio/ogg", "audio/webm", "audio/wav"],
  video: ["video/mp4", "video/webm", "video/quicktime"],
} as const;
export function validOrderAttachment(value: unknown): value is OrderAttachment {
  if (!value || typeof value !== "object") return false;
  const a = value as OrderAttachment;
  return (
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      a.id,
    ) &&
    Object.hasOwn(orderAttachmentMime, a.kind) &&
    (orderAttachmentMime[a.kind] as readonly string[]).includes(a.mime) &&
    typeof a.name === "string" &&
    a.name.length > 0 &&
    a.name.length <= 160 &&
    Number.isSafeInteger(a.size) &&
    a.size > 0 &&
    a.size <= 25 * 1024 * 1024
  );
}
export const orderAttachmentUrl = (
  entity: string,
  order: string,
  line: string,
  asset: string,
) =>
  `/api/sales/order-attachments?${new URLSearchParams({ entity, order, line, asset })}`;
