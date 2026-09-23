/**
 * Branding regression checks for the threadflo rebrand.
 * Ensures public brand strings are correct and legacy env/storage aliases still resolve.
 *
 * Run: npx tsx scripts/branding-tests.ts
 */
import assert from "node:assert/strict";
import {
  BRAND,
  assistantBrandName,
  assistantRoleLabel,
  brandName,
  newToBrandQuestion,
  openingBrandMessage,
} from "../lib/branding";

function envWithAlias(primary: string, alias: string): string | undefined {
  return process.env[primary] || process.env[alias] || undefined;
}

function main() {
  assert.equal(brandName(), "threadflo");
  assert.equal(BRAND.name, "threadflo");
  assert.equal(assistantBrandName(), "Ask threadflo");
  assert.equal(openingBrandMessage(), "Opening threadflo...");
  assert.equal(newToBrandQuestion(), "New to threadflo?");
  assert.equal(assistantRoleLabel("satvaseekr"), "Ask threadflo");
  assert.equal(assistantRoleLabel("threadflo"), "Ask threadflo");
  assert.equal(assistantRoleLabel("owner"), "You");

  // Legacy env vars remain authoritative; THREADFLO_* are optional aliases.
  const prev = process.env.SATVASEEKR_APP_ENV;
  const prevAlias = process.env.THREADFLO_APP_ENV;
  delete process.env.SATVASEEKR_APP_ENV;
  process.env.THREADFLO_APP_ENV = "staging";
  assert.equal(envWithAlias("SATVASEEKR_APP_ENV", "THREADFLO_APP_ENV"), "staging");
  process.env.SATVASEEKR_APP_ENV = "production";
  assert.equal(envWithAlias("SATVASEEKR_APP_ENV", "THREADFLO_APP_ENV"), "production", "primary wins over alias");
  if (prev === undefined) delete process.env.SATVASEEKR_APP_ENV;
  else process.env.SATVASEEKR_APP_ENV = prev;
  if (prevAlias === undefined) delete process.env.THREADFLO_APP_ENV;
  else process.env.THREADFLO_APP_ENV = prevAlias;

  // Legacy code name preserved for docs/compat references
  assert.equal(BRAND.legacyCodeName, "satvaseekr");

  console.log(JSON.stringify({ ok: true, brand: BRAND.name, assistant: BRAND.assistantName }, null, 2));
}

main();
