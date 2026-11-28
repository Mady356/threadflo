/** Production route quarantine cannot be opened by legacy environment flags. */
import assert from "node:assert/strict";
const { POST: worker } = await import("../../app/api/bridge/research/tally/route");
const { POST: device } = await import("../../app/api/bridge/agent/research-tally/route");
const saved = { ...process.env };
try {
  for (const key of ["CI", "VERCEL_ENV", "VERCEL_GIT_PULL_REQUEST_ID", "RESEARCH_SIMULATORS", "RESEARCH_FIXTURE_TESTING"]) delete process.env[key];
  Object.assign(process.env, { BRIDGE_TALLY_RESEARCH_ENABLED: "1", RESEARCH_LIVE_MODE: "authorized", RESEARCH_LIVE_AUTHORIZATION_REF: "SYNTHETIC-QUARANTINE-REGRESSION", RESEARCH_LIVE_PROVIDERS: "tally.bridge" });
  const routes: Array<(request: Request) => Promise<Response>> = [worker, device];
  for (const route of routes) {
    const response = await route(new Request("https://synthetic.invalid/api/bridge/research/tally", { method: "POST", body: JSON.stringify({ action: "submit", actorId: "unverified", kind: "accounting.post_invoice", payload: { xml: "<untrusted/>" } }) }));
    assert.equal(response.status, 404, "legacy flags must not expose the unverified requester path");
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(await response.json(), { error: "Research transport is unavailable", code: "disabled" });
  }
  console.log("PASS both production Tally research endpoints remain unavailable with all legacy enablement flags");
} finally {
  for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
  Object.assign(process.env, saved);
}
