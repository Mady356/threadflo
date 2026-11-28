export const dynamic = "force-dynamic";
// Release requires an independently verified invocation and current run binding.
// The separately reviewed transport must supply that authority before exposure.
export async function POST() {
  return Response.json({ error: "Research transport is unavailable", code: "disabled" }, { status: 404, headers: { "cache-control": "no-store" } });
}
