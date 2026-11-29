/**
 * Owner-run helper: exchanges a Zoho Self Client grant code for a one-hour *seeding* token and stores it in Keychain.
 *   npm run research:seed-token -- zoho com
 * Prompts with hidden input. Nothing is printed except the outcome. Not used by the research collector.
 */
import { execFileSync } from "node:child_process";
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { systemBin } from "../local-release.mts";

function hidden(prompt: string) {
  const muted = new Writable({ write: (_c, _e, cb) => cb() });
  process.stdout.write(prompt);
  const rl = createInterface({ input: process.stdin, output: muted, terminal: true });
  return new Promise<string>((resolve) => rl.question("", (v) => { rl.close(); process.stdout.write("\n"); resolve(v.trim()); }));
}

const ACCOUNTS: Record<string, string> = { com: "accounts.zoho.com", in: "accounts.zoho.in" };
const dc = process.argv[3] ?? "";
if (process.argv[2] !== "zoho" || !ACCOUNTS[dc]) { console.error("usage: research:seed-token -- zoho com|in"); process.exit(2); }
const code = await hidden("Self Client grant code: ");
const clientId = await hidden("Self Client ID: ");
const clientSecret = await hidden("Self Client secret: ");
const res = await fetch(`https://${ACCOUNTS[dc]}/oauth/v2/token`, { method: "POST", redirect: "error",
  body: new URLSearchParams({ grant_type: "authorization_code", code, client_id: clientId, client_secret: clientSecret }) });
const body = await res.json() as { access_token?: string; error?: string; scope?: string };
if (!res.ok || !body.access_token) { console.error(`Zoho refused the exchange: ${body.error ?? res.status}`); process.exit(1); }
execFileSync(systemBin("security"), ["add-generic-password", "-U", "-a", "threadflo-research-local", "-s", "ZOHO_SEED_ACCESS_TOKEN", "-w", body.access_token]);
console.log(`Stored ZOHO_SEED_ACCESS_TOKEN in Keychain (scope ${body.scope ?? "unknown"}; expires in about one hour).`);
