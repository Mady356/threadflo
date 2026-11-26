import assert from "node:assert/strict";
import {POST as open} from "../app/api/vision/sessions/route";
import {GET as read} from "../app/api/vision/sessions/[id]/route";
import {POST as attach} from "../app/api/vision/sessions/[id]/assets/route";
import {POST as submit} from "../app/api/vision/sessions/[id]/submit/route";
import {POST as correct} from "../app/api/vision/sessions/[id]/corrections/route";
import {POST as except} from "../app/api/vision/sessions/[id]/exceptions/route";
import {POST as review} from "../app/api/vision/sessions/[id]/review/route";
import {POST as abandon} from "../app/api/vision/sessions/[id]/abandon/route";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
if (url && !["localhost", "127.0.0.1"].includes(new URL(url).hostname)) {
  console.log("BLOCKED authenticated session HTTP: Supabase URL is not loopback, so these routes were not called.");
  process.exit(2);
}

const id = "00000000-0000-4000-8000-000000000030";
const context = {params: Promise.resolve({id})};
const body = JSON.stringify({revision: 1, idempotencyKey: "idem-key-1", entity: id, targetType: "draft", targetId: "draft-1", view: "overview", assetId: id, code: "potential_fold", reason: "folded", review: "reviewed", reviewed: []});
const post = (path: string) => new Request(`http://127.0.0.1${path}`, {method: "POST", body, headers: {"content-type": "application/json"}});

async function main() {
const responses = await Promise.all([
  open(post("/api/vision/sessions")),
  read(new Request(`http://127.0.0.1/api/vision/sessions/${id}`), context),
  attach(post(`/api/vision/sessions/${id}/assets`), context),
  submit(post(`/api/vision/sessions/${id}/submit`), context),
  correct(post(`/api/vision/sessions/${id}/corrections`), context),
  except(post(`/api/vision/sessions/${id}/exceptions`), context),
  review(post(`/api/vision/sessions/${id}/review`), context),
  abandon(post(`/api/vision/sessions/${id}/abandon`), context),
]);
for (const response of responses) {
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const payload = await response.json();
  assert.equal(payload.error, "Operational backend is not configured.");
}
console.log("PASS eight session routes refuse work when the operational backend is not configured");
}
main().catch(error => { console.error(error); process.exitCode = 1; });
