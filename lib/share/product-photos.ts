import type { ProductMedia } from "@/lib/passport/media";

export const PRODUCT_SHARE_LIMIT = 12;
export const PRODUCT_PHOTO_LIMIT = 24;
export type ProductShareRow = {
  id: string; name: string; code: string | null; photos: ProductMedia[];
  retail: number | null; wholesale: number | null; canQuote: boolean;
};
export type ProductPhotoLabels = {
  code: boolean; price: "none" | "retail" | "wholesale" | "quote";
  quotes: Record<string, string>;
};
const money = (value: number) => new Intl.NumberFormat("en-IN", {
  style: "currency", currency: "INR", maximumFractionDigits: 2, minimumFractionDigits: 0,
}).format(value);

export function productPhotoLabels(product: ProductShareRow, labels: ProductPhotoLabels) {
  const code = labels.code ? product.code || "Code unavailable" : "";
  let price = "";
  if (labels.price === "quote") {
    if (!product.canQuote) throw Error("Quote sharing is unavailable for this item.");
    const quote = labels.quotes[product.id]?.trim();
    if (!quote || !/^\d{1,8}(\.\d{1,2})?$/.test(quote)) throw Error(`Enter a valid GST-inclusive quote for ${product.name}.`);
    price = `Quote ${money(Number(quote))} · GST inclusive`;
  } else if (labels.price !== "none") {
    const value = product[labels.price];
    if (value == null) throw Error(`${product.name}: ${labels.price} price is unavailable. Choose another price option or deselect this item.`);
    price = `${labels.price === "retail" ? "Retail" : "Wholesale"} ${money(value)} · GST inclusive`;
  }
  return [code, price].filter(Boolean);
}

export async function renderSharePhoto(blob: Blob, labels: string[]) {
  const bitmap = await createImageBitmap(blob);
  try {
    const scale = Math.min(1, 1800 / Math.max(bitmap.width, bitmap.height));
    const width = Math.round(bitmap.width * scale);
    const height = Math.round(bitmap.height * scale);
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx || width < 1 || height < 1) throw Error("This photo cannot be prepared.");
    // A minimum output width keeps the footer readable on mobile, even with a tall source.
    canvas.width = Math.max(labels.length ? 600 : 1, width);
    const padding = Math.round(canvas.width * 0.045);
    const fontSize = Math.max(21, Math.round(canvas.width * 0.036));
    const step = Math.round(fontSize * 1.4);
    const wrap = (value: string, font: string) => {
      ctx.font = font;
      const lines: string[] = [];
      let line = "";
      for (const char of value) {
        if (line && ctx.measureText(line + char).width > canvas.width - 2 * padding) {
          lines.push(line.trim());
          line = "";
        }
        line += char;
      }
      if (line) lines.push(line.trim());
      return lines.map(text => ({ text, font }));
    };
    const footer = labels.flatMap((label, index) => wrap(label, `${index === 0 ? 600 : 400} ${fontSize}px system-ui`));
    canvas.height = height + (footer.length ? 2 * padding + step * footer.length : 0);
    ctx.fillStyle = "#faf8f5";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, (canvas.width - width) / 2, 0, width, height);
    ctx.textBaseline = "top";
    ctx.fillStyle = "#202326";
    footer.forEach(({ text, font }, index) => {
      ctx.font = font;
      ctx.fillText(text, padding, height + padding + index * step);
    });
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(result => result ? resolve(result) : reject(Error("This photo cannot be exported.")), "image/jpeg", 0.92));
  } finally { bitmap.close(); }
}
