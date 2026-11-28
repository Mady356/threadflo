export const dynamic = "force-dynamic";
// The experimental queue remains testable through injected services. Environment
// flags and a company bearer are not independent requester/run authorization.
export async function POST() {
  return Response.json({ error: "Research transport is unavailable", code: "disabled" }, { status: 404, headers: { "cache-control": "no-store" } });
}
