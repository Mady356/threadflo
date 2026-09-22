export async function visionRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, cache: "no-store" });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Please try again.");
  return result as T;
}
export type UploadedDocument = { id: string; files: Array<{ name: string; mime: string; url: string }> };
export async function uploadEvidence(files: File[], kind: "purchase_invoice" | "product_photo" | "job_receive") {
  const body = new FormData(); body.set("kind", kind); files.forEach(file => body.append("files", file));
  return visionRequest<UploadedDocument>("/api/vision/documents", { method: "POST", body });
}
