const MAX_EDGE = 2000;
const TARGET_BYTES = 3_200_000;

/** Shrink a camera photo so the upload fits the hosted request limit. PDFs pass through. */
export async function prepareUploadFile(file: File): Promise<File> {
  if (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")) {
    if (file.size > 4_000_000) throw new Error("That PDF is too large to upload. Photograph the invoice instead.");
    return file;
  }
  if (typeof createImageBitmap !== "function") return file;
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) throw new Error("This photo cannot be opened. Choose a JPEG or PNG.");
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  let quality = 0.82;
  let blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
  while (blob && blob.size > TARGET_BYTES && quality > 0.5) {
    quality = Math.round((quality - 0.1) * 10) / 10;
    blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
  }
  if (!blob) throw new Error("This photo cannot be opened. Choose a JPEG or PNG.");
  const stem = file.name.replace(/\.[^.]+$/, "") || "photo";
  return new File([blob], `${stem}.jpg`, { type: "image/jpeg" });
}

/** An empty or non-JSON server response is a failed save, not a parse crash. */
export async function readJsonResponse(response: Response): Promise<Record<string, unknown>> {
  const text = await response.text();
  if (!text.trim()) throw new Error("The photo could not be saved. Try again, or enter the details manually.");
  try {
    const parsed = JSON.parse(text) as unknown;
    return parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : {};
  } catch {
    throw new Error("The photo could not be saved. Try again, or enter the details manually.");
  }
}
