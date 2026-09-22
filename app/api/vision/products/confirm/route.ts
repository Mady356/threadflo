import { NextResponse } from "next/server";
import { boundedBody, visionContext, visionError, VisionError } from "@/lib/server/vision-storage";
import type { ImageSuggestions } from "@/lib/server/vision-provider";
export async function POST(request: Request) {
  try {
    const ctx = await visionContext(request);
    const body = await (await boundedBody(request, 16 * 1024)).json();
    if (typeof body.analysis_id !== "string" || !Array.isArray(body.keys)) throw new VisionError("Choose attributes to confirm.");
    const { data } = await ctx.db.from("item_image_analyses").select("*").eq("id", body.analysis_id).eq("business_id", ctx.businessId).single();
    if (!data || !["needs_review", "confirmed"].includes(data.status)) throw new VisionError("Analysis not ready", 409);
    if (data.status === "confirmed") return NextResponse.json({ attributes: data.confirmed_attributes_json });
    const suggestions = data.suggested_attributes_json as ImageSuggestions;
    const attributes = Object.fromEntries(suggestions.attributes.filter(a => body.keys.includes(a.key) && a.value !== null).map(a => [a.key, a.value]));
    const { error } = await ctx.db.from("item_image_analyses").update({ status: "confirmed", confirmed_attributes_json: attributes, confirmed_by: ctx.userId, confirmed_at: new Date().toISOString() }).eq("id", data.id).eq("business_id", ctx.businessId).eq("status", "needs_review");
    if (error) throw new Error("Confirmation failed");
    return NextResponse.json({ attributes }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return visionError(error); }
}
