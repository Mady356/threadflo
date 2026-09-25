import { NextResponse } from "next/server";
import { createVisualJob } from "@/lib/server/visual-decomposition-jobs";
export const runtime = "nodejs";

const allowed = new Set(["image/jpeg", "image/png", "image/webp"]);
export async function POST(request: Request) {
  try {
    const origin = request.headers.get("origin");
    if (origin && origin !== new URL(request.url).origin) return NextResponse.json({ error: "Request not allowed" }, { status: 403 });
    const form = await request.formData(), file = form.get("image");
    if (!(file instanceof File) || !allowed.has(file.type)) return NextResponse.json({ error: "Choose a JPEG, PNG or WebP image." }, { status: 400 });
    if (!file.size || file.size > 10 * 1024 * 1024) return NextResponse.json({ error: "Use an image up to 10 MB." }, { status: 413 });
    const job = createVisualJob(Buffer.from(await file.arrayBuffer()), { name: file.name.slice(0, 160), type: file.type });
    return NextResponse.json({ id: job.id, status: job.status, url: `/api/visual-decomposition/jobs/${job.id}` }, { status: 202, headers: { "Cache-Control": "no-store" } });
  } catch { return NextResponse.json({ error: "The image could not be read." }, { status: 400 }); }
}
