import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { readJsonResponse } from "./upload-file";
import { uploadFailureMessage } from "@/lib/smart-capture/client";
export async function uploadSalesReference(
  file: File,
  target: { entity: string; order: string; line: string; asset: string },
) {
  const payload = { ...target, size: file.size, mime: file.type };
  async function command(action: "reserve" | "finish") {
    const response = await fetch("/api/sales/order-media", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, action }),
      }),
      body = await readJsonResponse(response);
    if (!response.ok)
      throw Error(
        typeof body.error === "string"
          ? body.error
          : "Original photo upload not confirmed.",
      );
    return body;
  }
  const bytes = await file.arrayBuffer();
  if (!bytes.byteLength || bytes.byteLength !== file.size)
    throw Error(
      "Could not read this original photo. Keep it and select the original again.",
    );
  const session = await command("reserve");
  if (session.status === "stored") return String(session.id);
  try {
    const result = await createSupabaseBrowserClient()
      .storage.from(String(session.bucket))
      .uploadToSignedUrl(String(session.path), String(session.token), bytes, {
        contentType: file.type,
        upsert: false,
      });
    if (result.error) {
      try {
        return String((await command("finish")).id);
      } catch {
        throw Error(uploadFailureMessage(result.error));
      }
    }
  } catch (error) {
    try {
      return String((await command("finish")).id);
    } catch {
      throw Error(uploadFailureMessage(error));
    }
  }
  return String((await command("finish")).id);
}
