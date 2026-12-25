import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { NextRequest } from "next/server";
import { accountFlags, accountStatus, entropy, fieldProblem, formatMoney, formatTotal, isDate, linkHost, LogisticsError, looksSecret,
  monthlyCosts, monthlyMinor, needsALook, readFields, secretMessage, statusReasons, upcomingRenewals, type AccountView, type CostView,
  type SettingView, subscriptions, tabOf } from "../lib/living-map/hq-logistics-view";
import { settingHint, settingRules, settingsStatus } from "../lib/living-map/hq-logistics-settings";
import { looksPrivate } from "../lib/living-map/hq-slack-notes";
import { GET, POST } from "../app/api/internal/hq-worker/logistics/route";

const people = ["mady", "advik"];
const refused = (code: string) => (error: unknown) => error instanceof LogisticsError && error.code === code;

test("Logistics refuses anything that looks like a password, key or token, in every text field", () => {
  const secrets = [
    // Passwords as people type them.
    "vErcel!2026x", "Hunter2024!", "P@ssw0rd", "MySecretPass123", "Kalaa-Silks2",
    // Known key shapes.
    "sk-proj-" + randomBytes(12).toString("hex"), "sk-" + "a".repeat(30), "ghp_" + randomBytes(20).toString("hex").slice(0, 36), "github_pat_" + "A1".repeat(20),
    "xoxb-1234567890-" + randomBytes(8).toString("hex"), "xoxp-1234567890-abcdefghij", "AKIA" + "ABCDEFGHIJKLMNOP", "ASIA" + "ABCDEFGHIJKLMNOP",
    "-----BEGIN RSA PRIVATE KEY-----", "-----BEGIN OPENSSH PRIVATE KEY-----", "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl",
    "sk_live_" + "abcdEFGH1234ijkl", "AIzaSy" + "A1234567890abcdefghijklmnopqrstu", "glpat-" + "abcdefghij1234567890", "sb_secret_" + "abcdefghij12",
    // High-entropy strings: hex, base64, an AWS-style secret.
    randomBytes(16).toString("hex"), randomBytes(24).toString("base64url"), "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
    // Labelled secrets and secrets in links.
    "password: correcthorsebattery", "api_key=abcdef123456", "PIN: 4821", "https://founder:hunter22@example.com/admin",
    "https://example.com/reset?token=abc123", "https://example.com/x?api_key=1", "https://share.1password.com/s#" + randomBytes(24).toString("base64url"),
    // Inside a sentence.
    "The login is vErcel!2026x for now", "rotate sk-" + "b".repeat(40) + " soon",
  ];
  for (const secret of secrets) assert.equal(looksSecret(secret), true, secret);
  for (const secret of secrets) assert.equal(fieldProblem(secret), secretMessage, secret);
  // One that scored too low once, and many more: a random key never gets through by luck.
  assert.equal(looksSecret("b89bf9199b6b44f92c4491cc236d1418"), true);
  for (let i = 0; i < 5000; i++) { const key = randomBytes(16).toString("hex"); assert.equal(looksSecret(key), true, key); }
  assert.equal(secretMessage, "This looks like a password. Put it in the vault and link it here.");

  // The rest of HQ's screen is never weaker here.
  const elsewhere = ["/Users/mady/.ssh/id_ed25519", "/home/runner/work", "/tmp/x", "ghs_" + "a".repeat(36), "xoxe-1234567890ab", "eyJ" + "a".repeat(20) + ".b"];
  for (const sample of [...secrets, ...elsewhere]) if (looksPrivate(sample)) assert.equal(looksSecret(sample), true, sample);

  // Ordinary housekeeping text passes.
  const fine = ["1Password · Threadflo vault", "Threadflo vault · Vercel", "Uses the Vercel login", "Mady's phone", "Both phones", "Each founder",
    "https://start.1password.com/open/i?a=ABCDEFGHIJ&v=abcdefghij&i=abcdefghijk&h=my.1password.com",
    "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/view?usp=sharing", "$20/month", "₹1,099 a year", "founders@threadflo.in",
    "GSTIN 29ABCDE1234F1Z5", "iPhone15", "Team · 2 seats", "Business Starter", "Slack token: vault", "PIN code 560034",
    "Billed to Mady's card. Advik is a team member, not an owner.", "Sharma & Associates, Bengaluru · GST returns, TDS, annual filing · WhatsApp first",
    "Passwords, keys and codes live in the vault. Never in HQ, Slack or WhatsApp.", "If a key was ever screenshotted or pasted in chat, rotate it.",
    "Founders' agreement, trademark, pilot shop contracts", "Threadflo Technologies Pvt Ltd · 2026"];
  for (const text of fine) assert.equal(looksSecret(text), false, text);
  assert.ok(entropy("aaaaaaaa") < 1 && entropy(randomBytes(24).toString("hex")) > 3.3);
});

test("entries are read strictly: bounded, screened, owners and payers are founders, links are https", () => {
  const account = { service: "Vercel", purpose: "Hosts HQ and the merchant app", owner: "mady", sharedWith: ["advik", "mady", "advik"],
    loginWhere: "1Password · Threadflo vault", twoFactor: "Mady's phone", plan: "Pro", costAmount: "1,099", costCurrency: "INR", costCadence: "year",
    payer: "shared", renewsOn: "2027-01-14", notes: "Billed to Mady's card.\nAdvik is a team member." };
  const read = readFields("account", account, people);
  assert.deepEqual(read.sharedWith, ["advik"]);
  assert.equal(read.costAmount, "1099.00");
  assert.equal(read.notes, "Billed to Mady's card.\nAdvik is a team member.");
  // No cost: currency, cadence and payer are dropped.
  assert.deepEqual(readFields("account", { ...account, costAmount: "" }, people), { ...read, costAmount: null, costCurrency: null, costCadence: null, payer: null });
  for (const field of ["service", "purpose", "loginWhere", "twoFactor", "plan", "notes"]) {
    assert.throws(() => readFields("account", { ...account, [field]: "P@ssw0rd99" }, people), refused("private_text"), field);
  }
  assert.throws(() => readFields("account", { ...account, loginWhere: "https://u:p@vault.example" }, people), refused("private_text"));
  assert.throws(() => readFields("account", { ...account, loginWhere: "http://vault.example/item" }, people), refused("invalid_command"));
  assert.throws(() => readFields("account", { ...account, loginWhere: "javascript:alert(1)" }, people), refused("invalid_command"));
  assert.equal(readFields("account", { ...account, loginWhere: "https://start.1password.com/open/i?a=X&v=Y&i=Z" }, people).loginWhere,
    "https://start.1password.com/open/i?a=X&v=Y&i=Z");
  assert.throws(() => readFields("account", { ...account, owner: "someone" }, people), refused("invalid_command"));
  assert.throws(() => readFields("account", { ...account, sharedWith: ["stranger"] }, people), refused("invalid_command"));
  assert.throws(() => readFields("account", { ...account, payer: "stranger" }, people), refused("invalid_command"));
  assert.throws(() => readFields("account", { ...account, service: "" }, people), refused("invalid_command"));
  assert.throws(() => readFields("account", { ...account, service: "x".repeat(81) }, people), refused("invalid_command"));
  assert.throws(() => readFields("account", { ...account, notes: "x".repeat(401) }, people), refused("invalid_command"));
  assert.throws(() => readFields("account", { ...account, renewsOn: "2027-02-30" }, people), refused("invalid_command"));
  assert.throws(() => readFields("account", { ...account, costAmount: "-5" }, people), refused("invalid_command"));
  assert.throws(() => readFields("account", { ...account, costAmount: "1.999" }, people), refused("invalid_command"));
  assert.throws(() => readFields("account", { ...account, costAmount: "20", costCurrency: "EUR" }, people), refused("invalid_command"));
  assert.throws(() => readFields("account", { ...account, sharedWith: "advik" }, people), refused("invalid_command"));
  assert.throws(() => readFields("account", null, people), refused("invalid_command"));
  // Control characters become spaces; one-line fields stay on one line.
  assert.equal(readFields("account", { ...account, service: "Ver\u200bcel\nHQ" }, people).service, "Ver cel HQ");

  assert.deepEqual(readFields("cost", { name: "Claude Max", amount: 100, currency: "USD", cadence: "month", payer: "mady", renewsOn: null, note: "" }, people),
    { name: "Claude Max", amount: "100.00", currency: "USD", cadence: "month", payer: "mady", renewsOn: null, note: null });
  assert.throws(() => readFields("cost", { name: "Claude Max", amount: "", currency: "USD", cadence: "month", payer: "mady" }, people), refused("invalid_command"));
  assert.deepEqual(readFields("contact", { name: "Ritu Sharma", role: "CA", detail: "" }, people), { name: "Ritu Sharma", role: "CA", detail: null });
  assert.throws(() => readFields("contact", { name: "Ritu", role: "CA", detail: "OTP: 482193" }, people), refused("private_text"));
  assert.equal(readFields("document", { title: "GST registration", url: "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/view" }, people).detail, null);
  assert.throws(() => readFields("document", { title: "PAN", url: "http://drive.google.com/x" }, people), refused("invalid_command"));
  assert.throws(() => readFields("document", { title: "PAN", url: "drive.google.com/x" }, people), refused("invalid_command"));
  assert.throws(() => readFields("rule", { text: "Rotate keys", position: -1 }, people), refused("invalid_command"));
  assert.deepEqual(readFields("rule", { text: "Rotate keys", position: 3 }, people), { text: "Rotate keys", position: 3 });
  assert.ok(isDate("2028-02-29") && !isDate("2027-02-29") && !isDate("2027-1-1"));
  assert.equal(linkHost("https://docs.google.com/document/d/x"), "Google Drive");
  assert.equal(linkHost("https://www.example.com/a"), "example.com");
});

const at = new Date().toISOString();
const acct = (over: Partial<AccountView>): AccountView => ({ id: randomUUID(), updatedAt: at, updatedBy: randomUUID(), service: "Vercel", purpose: null,
  owner: "mady", sharedWith: ["advik"], loginWhere: "1Password · Threadflo vault", twoFactor: null, plan: "Pro", costAmount: null, costCurrency: null,
  costCadence: null, payer: null, renewsOn: null, notes: null, ...over });
const cost = (over: Partial<CostView>): CostView => ({ id: randomUUID(), updatedAt: at, updatedBy: randomUUID(), name: "Claude Max", amount: "100.00",
  currency: "USD", cadence: "month", payer: "mady", renewsOn: null, note: null, ...over });

test("HQ works out each account's status itself", () => {
  const today = "2026-12-21";
  assert.deepEqual(accountFlags(acct({}), today), []);
  assert.equal(accountStatus(acct({}), today), "ok");
  assert.equal(accountStatus(acct({ sharedWith: [] }), today), "owner_only");
  assert.equal(accountStatus(acct({ loginWhere: null }), today), "missing_from_vault");
  assert.equal(accountStatus(acct({ renewsOn: "2027-01-20" }), today), "renewal_soon");
  assert.equal(accountStatus(acct({ renewsOn: "2027-01-21" }), today), "ok");
  assert.equal(accountStatus(acct({ renewsOn: "2026-12-01" }), today), "renewal_soon");
  assert.deepEqual(accountFlags(acct({ loginWhere: null, sharedWith: [], renewsOn: "2026-12-25" }), today), ["missing_from_vault", "owner_only", "renewal_soon"]);
  assert.equal(statusReasons(acct({ renewsOn: "2027-03-01" }), today), "Two people can sign in · the login is in the vault · renewal is more than 30 days away");
  assert.equal(statusReasons(acct({ sharedWith: [], loginWhere: null, renewsOn: "2026-12-22" }), today), "Only Mady can sign in · no vault link is recorded · renews in 1 day");
  const settings: SettingView[] = [{ name: "THREADFLO_HQ_DATABASE_URL", group: "Database", status: "missing", malformed: false, purpose: "" },
    { name: "AI_GATEWAY_API_KEY", group: "Slack notes and AI", status: "optional", malformed: false, purpose: "" }];
  const look = needsALook({ today, settings, accounts: [acct({ service: "Supabase · merchant", owner: "advik", sharedWith: [] }), acct({}),
    acct({ service: "GoDaddy", plan: "Domain", renewsOn: "2027-01-06" })] });
  assert.deepEqual(look.map(row => [row.title, row.reason]), [["Supabase · merchant", "Only Advik can sign in"], ["GoDaddy", "Domain renews 6 Jan"],
    ["THREADFLO_HQ_DATABASE_URL", "Missing on this HQ"]]);
});

test("monthly totals: yearly amounts divided by twelve, kept per currency and per payer", () => {
  assert.equal(monthlyMinor("1099.00", "year"), 9200);
  assert.equal(monthlyMinor("19.99", "month"), 1999);
  assert.equal(monthlyMinor("20.00", "month"), 2000);
  assert.equal(monthlyMinor("5.00", "year"), 0);
  assert.equal(monthlyMinor("6.00", "year"), 100);
  const accounts = [acct({ service: "Vercel", plan: "Pro", costAmount: "20.00", costCurrency: "USD", costCadence: "month", payer: "shared" }),
    acct({ service: "Google Workspace", plan: "Business Starter", costAmount: "272.00", costCurrency: "INR", costCadence: "month", payer: "shared" }),
    acct({ service: "GoDaddy", plan: null, costAmount: "1104.00", costCurrency: "INR", costCadence: "year", payer: "shared", renewsOn: "2027-01-06" }),
    acct({ service: "Slack", costAmount: null })];
  const costs = [cost({ name: "Claude Max", amount: "100.00" }), cost({ name: "Cursor Pro", amount: "20.00" }),
    cost({ name: "ChatGPT Plus", amount: "20.00", payer: "advik" }), cost({ name: "Gemini", amount: "240.00", cadence: "year", payer: "advik", renewsOn: "2027-06-01" })];
  const money = monthlyCosts(accounts, costs, people);
  assert.deepEqual(money.groups.map(group => [group.payer, group.lines.map(line => line.name), group.total]), [
    ["shared", ["Vercel Pro", "Google Workspace Business Starter", "GoDaddy"], { USD: 2000, INR: 27200 + 9200 }],
    ["mady", ["Claude Max", "Cursor Pro"], { USD: 12000, INR: 0 }],
    ["advik", ["ChatGPT Plus", "Gemini"], { USD: 4000, INR: 0 }],
  ]);
  assert.deepEqual(money.total, { USD: 18000, INR: 36400 });
  assert.equal(formatTotal(money.total), "$180 + ₹364");
  assert.equal(formatTotal({ USD: 0, INR: 0 }), "—");
  assert.equal(formatMoney(109900, "INR"), "₹1,099");
  assert.equal(formatMoney(10000000, "INR"), "₹1,00,000");
  assert.equal(formatMoney(1050, "USD"), "$10.50");
  // A payer who is not a current founder still counts, after the founders.
  assert.deepEqual(monthlyCosts([], [cost({ payer: "zoya" }), cost({ payer: "mady" })], people).groups.map(group => group.payer), ["mady", "zoya"]);
  const upcoming = upcomingRenewals(accounts, costs, "2026-12-21");
  assert.deepEqual(upcoming.map(row => [row.name, row.renewsOn, row.soon]), [["GoDaddy", "2027-01-06", true]]);
});

test("Keys & settings come from this runtime's environment: names and statuses only, never a value", () => {
  const ref = "abcdefghijklmnopqrst";
  const values = { THREADFLO_HOSTED_HQ: "1", SATVASEEKR_APP_ENV: "staging", THREADFLO_HQ_SUPABASE_REF: ref, NEXT_PUBLIC_SUPABASE_URL: `https://${ref}.supabase.co`,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "sb_publishable_" + randomBytes(16).toString("hex"), THREADFLO_ENGINEERING_ORIGIN: "https://hq.example.test",
    THREADFLO_OPERATOR_USER_IDS: randomUUID() + "," + randomUUID(), THREADFLO_ENGINEERING_FOUNDER_IDS: randomUUID(),
    THREADFLO_HQ_DATABASE_URL: "postgresql://threadflo_hq_runtime:" + randomBytes(12).toString("hex") + "@db." + ref + ".supabase.co:5432/postgres",
    THREADFLO_HQ_WORKER_TOKEN_SECRET: randomBytes(32).toString("hex"), THREADFLO_HQ_SLACK_BOT_TOKEN: "xoxb-" + randomBytes(12).toString("hex"),
    THREADFLO_HQ_SLACK_CHANNEL_ID: "C0HQFOUNDERS", AI_GATEWAY_API_KEY: "vck_" + randomBytes(16).toString("hex"), THREADFLO_HQ_SLACK_MODEL: "not a model" };
  const settings = settingsStatus(values);
  const status = Object.fromEntries(settings.map(setting => [setting.name, setting.malformed ? "malformed" : setting.status]));
  assert.equal(status.THREADFLO_HQ_DATABASE_URL, "set");
  assert.equal(status.THREADFLO_HQ_WORKER_TOKEN_SECRET, "set");
  assert.equal(status.AI_GATEWAY_API_KEY, "set");
  // Slack is half set up, so its missing settings are missing; notes need their founders list.
  assert.equal(status.THREADFLO_HQ_SLACK_SIGNING_SECRET, "missing");
  assert.equal(status.THREADFLO_HQ_SLACK_FOUNDERS, "missing");
  assert.equal(status.THREADFLO_HQ_SLACK_MODEL, "malformed");
  // Notifications are not started: optional.
  assert.equal(status.THREADFLO_HQ_PUSH_PUBLIC_KEY, "optional");
  assert.equal(status.VERCEL_OIDC_TOKEN, "optional");
  assert.equal(settingsStatus(values, { oidc: true }).find(setting => setting.name === "VERCEL_OIDC_TOKEN")!.status, "set");
  // Nothing of any value, not even its start or its length, is in what HQ sends to the page.
  const sent = JSON.stringify(settings);
  // ("1" and "staging" are too short to test: the purposes say "staging" themselves.)
  for (const value of Object.values(values).filter(value => value.length >= 12)) {
    assert.ok(!sent.includes(value), "a value leaked");
    assert.ok(!sent.includes(value.slice(0, 8)), "a prefix leaked");
  }
  // No digits at all: no length, count or fragment of a value.
  assert.doesNotMatch(JSON.stringify(settings.map(({ status, malformed }) => ({ status, malformed }))), /\d/);
  for (const setting of settings) assert.deepEqual(Object.keys(setting).sort(), ["group", "malformed", "name", "purpose", "status"]);
  assert.ok(settings.every(setting => typeof setting.malformed === "boolean"));
  // An empty environment: every required setting is missing, the rest optional.
  const bare = settingsStatus({});
  for (const rule of settingRules) assert.equal(bare.find(setting => setting.name === rule.name)!.status, rule.need === "required" ? "missing" : "optional", rule.name);
  // The supabase URL must match the HQ's own project.
  assert.equal(settingsStatus({ ...values, NEXT_PUBLIC_SUPABASE_URL: "https://other.supabase.co" }).find(setting => setting.name === "NEXT_PUBLIC_SUPABASE_URL")!.malformed, true);
  assert.match(settingHint, /Vercel → threadflo-hq → Environment Variables with Preview ticked \(not Production\)/);
  for (const prefix of ["THREADFLO_HQ_SLACK_", "THREADFLO_HQ_PUSH_", "THREADFLO_HQ_WORKER_", "THREADFLO_HQ_DATABASE_", "THREADFLO_HQ_CHATGPT_"]) {
    assert.ok(settingRules.some(rule => rule.name.startsWith(prefix)), prefix);
  }
});

test("the Logistics API answers founders only: anyone else gets not found, and nothing is read or written", async () => {
  const req = (method: string, body?: unknown) => new NextRequest("https://hq.example.test/api/internal/hq-worker/logistics",
    { method, headers: { "content-type": "application/json", origin: "https://hq.example.test" }, body: body ? JSON.stringify(body) : undefined });
  const get = await GET(req("GET"));
  assert.equal(get.status, 404);
  assert.deepEqual(await get.json(), { error: "not_found" });
  const post = await POST(req("POST", { action: "save", kind: "account", fields: { service: "Vercel" } }));
  assert.equal(post.status, 404);
  assert.equal(post.headers.get("cache-control"), "private, no-store");
});

test("a link to a section of Logistics opens the tab that holds it", () => {
  assert.deepEqual(["", "#logistics-accounts", "#logistics-look", "#logistics-money", "#logistics-settings", "#logistics-devices", "#logistics-connections", "#logistics-contacts", "#logistics-rules"].map(tabOf),
    ["logins", "logins", "logins", "expenses", "setup", "setup", "setup", "people", "people"]);
});

test("Expenses lists every subscription once, the next to renew first, with what it costs and who pays", () => {
  const edited = { updatedAt: "2026-12-01T00:00:00Z", updatedBy: "00000000-0000-4000-8000-000000000001" };
  const account = (over: Record<string, unknown>) => ({ id: String(over.service), service: "", purpose: null, owner: "mady", sharedWith: ["advik"], loginWhere: "Vault", twoFactor: null, plan: null,
    costAmount: null, costCurrency: null, costCadence: null, payer: null, renewsOn: null, notes: null, ...edited, ...over }) as never;
  const rows = subscriptions([
    account({ service: "Vercel", plan: "Pro", costAmount: "20.00", costCurrency: "USD", costCadence: "month", payer: "shared" }),
    account({ service: "GoDaddy", costAmount: "1099.00", costCurrency: "INR", costCadence: "year", payer: "mady", renewsOn: "2027-01-06" }),
    account({ service: "Slack" }),
    account({ service: "Figma", renewsOn: "2027-03-01" }),
  ], [{ id: "c1", name: "Google Workspace", amount: "1150.00", currency: "INR", cadence: "month", payer: "shared", renewsOn: "2026-12-28", note: "Business Starter", ...edited }], "2026-12-25");
  // Slack has neither a cost nor a renewal date, so it is not a subscription. Dated rows come first, soonest first.
  assert.deepEqual(rows.map(row => [row.name, row.kind, row.plan, row.amount, row.payer, row.renewsOn, row.soon]), [
    ["Google Workspace", "cost", "Business Starter", "1150.00", "shared", "2026-12-28", true],
    ["GoDaddy", "account", null, "1099.00", "mady", "2027-01-06", true],
    ["Figma", "account", null, null, null, "2027-03-01", false],
    ["Vercel", "account", "Pro", "20.00", "shared", null, false],
  ]);
  assert.deepEqual(subscriptions([], [], "2026-12-25"), []);
});
