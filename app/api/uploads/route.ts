import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";

const safeName = (name: string) => name.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "upload";

export async function POST(request: Request) {
  const form = await request.formData();
  const file = form.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "No file uploaded" }, { status: 400 });
  }

  const bytes = Buffer.from(await file.arrayBuffer());
  const uploadDir = path.join(process.cwd(), "public", "uploads");
  await mkdir(uploadDir, { recursive: true });

  const fileName = `${Date.now()}-${safeName(file.name)}`;
  const diskPath = path.join(uploadDir, fileName);
  await writeFile(diskPath, bytes);

  return NextResponse.json({
    url: `/uploads/${fileName}`,
    file_name: file.name,
    stored_name: fileName,
    mime_type: file.type || "application/octet-stream",
    file_size: file.size,
  });
}
