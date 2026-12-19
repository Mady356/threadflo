// Acceptance may only target the original Purchase stack or the isolated V3 stack.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const localReview={email:'owner@purchase.threadflo.test',password:'LocalPurchaseReview-2026!'};

const v3 = process.env.PURCHASE_LOCAL_TARGET === "v3";
const root = fileURLToPath(new URL("../", import.meta.url));

export function purchaseLocalOrigin(defaultPort = 3195) {
  const url = process.env.PURCHASE_ACTUAL_URL || `http://127.0.0.1:${v3 ? 3218 : defaultPort}`;
  const allowed = v3 ? [3218, 3224] : [3195, 3197];
  assert(allowed.some(port => url === `http://127.0.0.1:${port}`), "Expected the selected local Purchase server");
  return url;
}

export function purchaseLocalStatus() {
  let status;
  if (v3 && process.env.PURCHASE_USE_SAVED_LOCAL_STATUS === "1") {
    status = JSON.parse(readFileSync(new URL("../.threadflo-local/v3-auth/status.json", import.meta.url), "utf8"));
  } else {
    const cli = process.env.SUPABASE_LOCAL_CLI;
    assert(cli, "Set SUPABASE_LOCAL_CLI to the installed local CLI JavaScript entry point");
    const args = [cli, "status", "-o", "json"];
    if (v3) args.push("--workdir", ".threadflo-local/v3-supabase");
    status = JSON.parse(execFileSync(process.execPath, args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }));
  }
  const db = new URL(status.DB_URL);
  assert.equal(db.hostname, "127.0.0.1");
  assert.equal(db.port, v3 ? "55722" : "55422");
  assert.equal(db.pathname, "/postgres");
  assert.equal(status.API_URL, v3 ? "http://127.0.0.1:55721" : "http://127.0.0.1:55421");
  return status;
}
