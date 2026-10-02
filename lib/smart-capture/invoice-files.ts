export const INVOICE_ACCEPT =
  ".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp";

/** Normalize browser MIME omissions; the server still verifies actual file bytes. */
export function invoiceFiles(files: File[]): File[] {
  if (!files.length) throw Error("Choose an invoice document first.");
  const types: Record<string, string> = {
    pdf: "application/pdf",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    webp: "image/webp",
  };
  const normalized = files.map((file) => {
    if (!file.size || file.size > 25 * 1024 * 1024)
      throw Error("Each document must be non-empty and no larger than 25 MB.");
    const extension = file.name.split(".").pop()?.toLowerCase() || "";
    const mime =
      file.type === "image/jpg"
        ? "image/jpeg"
        : !file.type || file.type === "application/octet-stream"
          ? types[extension]
          : file.type;
    if (!Object.values(types).includes(mime))
      throw Error(
        "Choose a PDF, JPG, PNG or WebP invoice. For other formats, export to PDF first.",
      );
    return mime === file.type
      ? file
      : new File([file], file.name, {
          type: mime,
          lastModified: file.lastModified,
        });
  });
  if (
    normalized.length > 8 ||
    (normalized.some((f) => f.type === "application/pdf") &&
      normalized.length !== 1)
  )
    throw Error(
      "Choose one PDF (up to 30 pages), or up to eight images of the same invoice. Do not mix PDFs and images.",
    );
  if (
    normalized.reduce((total, file) => total + file.size, 0) >
    50 * 1024 * 1024
  )
    throw Error("Choose documents totalling no more than 50 MB.");
  return normalized;
}
