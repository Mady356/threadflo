import {instrumentRoute} from '@/lib/server/performance';
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { hostedUploadsEnabled, sniffedMime } from "@/lib/server/invoice-upload";
import { storeDocument, visionContext, visionError, VisionError } from "@/lib/server/vision-storage";

export const runtime = "nodejs";

const safeName = (name: string) => name.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "upload";

async function handlePOST(request: Request) {
  try {
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) return NextResponse.json({ error: "No file uploaded" }, { status: 400 });
    if (!file.size) return NextResponse.json({ error: "The file is empty." }, { status: 400 });
    if (file.size > 10 * 1024 * 1024) return NextResponse.json({ error: "Use a photo or PDF up to 10 MB." }, { status: 413 });

    const bytes = Buffer.from(await file.arrayBuffer());
    const mime = sniffedMime(bytes);
    if (!mime) return NextResponse.json({ error: "Choose a JPEG, PNG, WebP image or invoice PDF." }, { status: 400 });

    if (!hostedUploadsEnabled()) {
      const uploadDir = path.join(process.cwd(), "public", "uploads");
      await mkdir(uploadDir, { recursive: true });
      const fileName = `${Date.now()}-${safeName(file.name)}`;
      await writeFile(path.join(uploadDir, fileName), bytes);
      return NextResponse.json({
        url: `/uploads/${fileName}`,
        file_name: file.name,
        stored_name: fileName,
        mime_type: mime,
        file_size: file.size,
      });
    }

    const ctx = await visionContext(request);
    const saved = await storeDocument(ctx, [new File([new Uint8Array(bytes)], file.name, { type: mime })], "purchase_invoice");
    return NextResponse.json({
      url: `/api/vision/documents/${saved.id}`,
      file_name: file.name,
      stored_name: saved.id,
      mime_type: mime,
      file_size: file.size,
    });
  } catch (error) {
    if (error instanceof VisionError) return visionError(error);
    const status = typeof (error as { status?: number }).status === "number" ? (error as { status: number }).status : 503;
    const message = error instanceof Error && status < 500 ? error.message : "The photo could not be saved. Try again.";
    return NextResponse.json({ error: message }, { status });
  }
}

export const POST=instrumentRoute('upload',handlePOST);
