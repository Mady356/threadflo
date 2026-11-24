import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { readJsonResponse } from "./upload-file";
import {
  validOrderAttachment,
  type OrderAttachment,
} from "./sales-order-attachments";
export async function uploadOrderAttachment(
  file: File,
  descriptor: Pick<OrderAttachment, "id" | "kind">,
  target: {
    entity: string;
    order: string;
    line: string;
    productionDemand?: true;
    revision?: number;
  },
): Promise<OrderAttachment> {
  const attachment: OrderAttachment = {
    ...descriptor,
    name: file.name.slice(0, 160),
    mime: file.type,
    size: file.size,
  };
  if (!validOrderAttachment(attachment))
    throw Error(
      "Choose a supported original photo, recording or measurement image/PDF up to 25 MB.",
    );
  if (
    target.productionDemand &&
    (!Number.isSafeInteger(target.revision) || target.revision! < 1)
  )
    throw Error(
      "Reload the exact pending Sales Order revision before uploading execution instructions.",
    );
  const bytes = await file.arrayBuffer();
  const sha256 = Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
  const command = async (action: "reserve" | "finish") => {
    const response = await fetch("/api/sales/order-attachments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...target, ...attachment, sha256, action }),
      }),
      body = await readJsonResponse(response);
    if (!response.ok)
      throw Error(
        typeof body.error === "string"
          ? body.error
          : "Original attachment upload not confirmed.",
      );
    return body;
  };
  const session = await command("reserve");
  if (session.status === "stored") return attachment;
  try {
    if (session.localUploadUrl) {
      const response = await fetch(String(session.localUploadUrl), {
        method: "PUT",
        headers: { "Content-Type": file.type },
        body: bytes,
      });
      if (!response.ok) {
        const body = await readJsonResponse(response);
        throw Error(String(body.error || "Original not saved."));
      }
    } else {
      const result = await createSupabaseBrowserClient()
        .storage.from(String(session.bucket))
        .uploadToSignedUrl(String(session.path), String(session.token), bytes, {
          contentType: file.type,
          upsert: false,
        });
      if (result.error) throw result.error;
    }
  } catch (error) {
    // An ambiguous storage response may have committed. Verify that exact
    // reservation before offering a retry; never generate a new upload UUID.
    try {
      await command("finish");
      return attachment;
    } catch {
      throw error;
    }
  }
  await command("finish");
  return attachment;
}
