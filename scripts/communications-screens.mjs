// Captures Communications screens from a running `npm run dev:comms` server (fictional data).
// Usage: node scripts/communications-screens.mjs http://localhost:3000 <token>
// Failed/uncertain delivery states are set directly in the local database
// (the local provider runs inside the worker process); everything else goes
// through the app's own APIs and the local-provider simulator.
import { chromium } from "@playwright/test";
import { mkdirSync } from "node:fs";
import pg from "pg";

const [base, token] = process.argv.slice(2);
if (!base || !token) throw Error("Usage: node scripts/communications-screens.mjs <base-url> <token>");
const out = "docs/communications/screenshots";
mkdirSync(out, { recursive: true });
const db = new pg.Client({ connectionString: "postgresql://postgres@127.0.0.1:55432/threadflo_production_isolated_comms_dev" });
await db.connect();
const browser = await chromium.launch();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function session(viewport) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  page.setDefaultTimeout(60000);
  await page.goto(`${base}/api/dev/local-session?token=${token}&next=/more`);
  await page.waitForURL("**/more");
  await page.getByText("Communications", { exact: true }).first().waitFor();
  return page;
}
const api = (page, path, body, method) => page.evaluate(async ([path, body, method]) => {
  const r = await fetch(path, body ? { method: method || "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});
  return r.json();
}, [path, body, method]);
async function shot(page, name, opts = {}) {
  await wait(600);
  await page.screenshot({ path: `${out}/${name}.png`, fullPage: opts.full ?? false });
  console.log(`  ${name}.png`);
}
async function settle(page, url, text) {
  await page.goto(`${base}${url}`);
  if (text) await page.getByText(text).first().waitFor();
  await page.waitForLoadState("networkidle").catch(() => undefined);
}

const m = await session({ width: 390, height: 844 });
await shot(m, "01-more-communications-entry");

const rows = (await api(m, "/api/communications/inbox?filter=all")).rows;
const ramesh = rows.find((r) => r.title === "Ramesh Kumar");
const imran = rows.find((r) => r.title === "Imran Sheikh");
await api(m, "/api/communications/dev/simulate", { kind: "inbound", conversationId: ramesh.id, text: "10 pieces ready. Shaam tak bhej dunga" });
await api(m, "/api/communications/dev/simulate", { kind: "inbound", conversationId: imran.id, text: "10 ready" });
await api(m, "/api/communications/dev/simulate", { kind: "inbound", from: "+91 90000 00099", text: "Payment kab milega?" });
await wait(5000);
// Recovery fixtures: Ramesh's acknowledgment outcome unknown; Imran's job message rejected by the provider.
await db.query(`update comms_outbox set status='uncertain', reason='timeout', last_error='No response from WhatsApp; the message may or may not have been sent.' where id=(select o.id from comms_outbox o where o.purpose='acknowledgment' and o.conversation_id=$1 limit 1)`, [ramesh.id]);
await db.query(`update comms_messages set status='uncertain', status_detail='No response from WhatsApp' where id=(select message_id from comms_outbox where purpose='acknowledgment' and conversation_id=$1 limit 1)`, [ramesh.id]);
await db.query(`update comms_outbox set status='failed', reason='undeliverable', last_error_code='undeliverable', last_error='Message undeliverable (simulated)' where id=(select id from comms_outbox where rule_key='production.job_issued' and conversation_id=$1 order by created_at limit 1)`, [imran.id]);
await db.query(`update comms_messages set status='failed', status_detail='Message undeliverable (simulated)', error_code='131026' where id=(select message_id from comms_outbox where rule_key='production.job_issued' and conversation_id=$1 order by created_at limit 1)`, [imran.id]);

await settle(m, "/more/communications", "reported ready");
await shot(m, "02-inbox-needs-action");
await settle(m, `/more/communications/c/${ramesh.id}`, "Recognised update");
await shot(m, "03-conversation-ready-for-pickup");
await shot(m, "04-conversation-ready-full", { full: true });
await settle(m, `/more/communications/c/${imran.id}`, "Which job");
await shot(m, "05-ambiguous-which-job-and-failed-send", { full: true });
const unknown = (await api(m, "/api/communications/inbox?filter=all")).rows.find((r) => r.contactType === "Unknown contact");
await settle(m, `/more/communications/c/${unknown.id}`, "Unknown number");
await shot(m, "06-unknown-contact-link");
await settle(m, "/production", "reported");
await shot(m, "07-production-home-ready-line");
await settle(m, `/production?job=${ramesh.jobId}`, "Receive items");
await m.locator(".cm-job").waitFor();
await m.locator(".cm-job").scrollIntoViewIfNeeded();
await shot(m, "08-production-job-messages");
await settle(m, "/more/communications/automations", "New job recorded");
await shot(m, "09-automations", { full: true });
await settle(m, "/more/communications/contacts", "Job workers");
await shot(m, "10-contacts", { full: true });
await settle(m, "/more/communications/settings", "Templates");
await shot(m, "11-whatsapp-settings-local-test", { full: true });

// Empty "Needs action" after the shop has seen everything.
for (const r of (await api(m, "/api/communications/inbox?filter=needs")).rows) await api(m, `/api/communications/conversations/${r.id}/seen`, {});
for (const o of (await db.query("select id from comms_outbox where status in ('failed','uncertain') and resolved_at is null")).rows) await api(m, `/api/communications/outbox/${o.id}`, { action: "dismiss" });
await settle(m, "/more/communications", "Nothing needs action");
await shot(m, "12-inbox-empty-needs-action");

// Not connected: the honest state, then reconnect the local provider.
await api(m, "/api/communications/connection", { action: "disable" });
await settle(m, "/more/communications", "WhatsApp connection not configured");
await shot(m, "13-inbox-not-connected");
await settle(m, "/more/communications/settings", "No WhatsApp number connected");
await shot(m, "14-settings-not-configured", { full: true });
await api(m, "/api/communications/connection", { action: "use_local" });

const d = await session({ width: 1280, height: 900 });
await settle(d, "/more/communications?tab=all", "Ramesh Kumar");
await shot(d, "15-desktop-inbox");
await settle(d, `/more/communications/c/${ramesh.id}`, "Recognised update");
await shot(d, "16-desktop-conversation", { full: true });

await browser.close();
await db.end();
