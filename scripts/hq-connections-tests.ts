import assert from "node:assert/strict";
import { test } from "node:test";
import { connectionGroups, type WhatsAppConnection } from "../lib/living-map/hq-connections";
import { settingsStatus } from "../lib/living-map/hq-logistics-settings";
import type { WorkerOverviewView } from "../lib/living-map/hq-work";
import { whatsappConnections } from "../lib/communication-pilot/service";
import type { PilotAccount, PilotStore } from "../lib/communication-pilot/store";

const now = Date.parse("2026-12-23T10:00:00Z"), ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
const base: WorkerOverviewView = { devices: [], jobs: [], events: [] };
const row = (data: Partial<WorkerOverviewView>, id: string) => connectionGroups({ ...base, ...data }, now).flatMap(group => group.rows).find(item => item.id === id)!;
const account = (over: Partial<WhatsAppConnection>): WhatsAppConnection => ({ label: "Example outreach", mine: true, state: "on", problem: null, seenAt: ago(4), tracked: 3, ...over });
const whatsapp = (...accounts: WhatsAppConnection[]) => row({ connections: { whatsapp: { state: "ready", accounts }, github: true } }, "whatsapp");

test("a status says only what HQ knows", () => {
  for (const id of ["whatsapp", "slack", "ai", "github", "settings"]) assert.equal(row({}, id).status, "Couldn’t check", id);
  assert.equal(row({ connections: { whatsapp: { state: "unavailable", accounts: [] }, github: false } }, "whatsapp").status, "Couldn’t check");
  assert.equal(row({ connections: { whatsapp: { state: "off", accounts: [] }, github: false } }, "github").status, "Not set up");
  assert.equal(row({}, "gmail").status, "Couldn’t check"); assert.equal(row({}, "wispr").status, "Through Claude"); assert.equal(row({}, "wispr").action, undefined);
});
test("WhatsApp: working, stopped, unfinished, and no link to a page the founder cannot open", () => {
  assert.equal(whatsapp().status, "Not set up"); assert.equal(whatsapp().action, undefined);
  assert.deepEqual([whatsapp(account({})).status, whatsapp(account({})).action?.label], ["Connected", "Manage"]);
  assert.equal(whatsapp(account({ mine: false })).action?.label, "Open");
  const stopped = whatsapp(account({}), account({ label: "Second", state: "problem", problem: "The Mac was unlinked from WhatsApp. Link it again." }));
  assert.equal(stopped.tone, "warn"); assert.match(stopped.details[1].text, /unlinked/);
  assert.equal(whatsapp(account({ state: "waiting" })).status, "Not finished"); assert.equal(whatsapp(account({ state: "off" })).status, "Off");
  assert.match(whatsapp(account({ tracked: null })).details[0].text, /Every chat except/);
});
test("Slack, Macs and settings", () => {
  const slack = (state: "ready" | "unset" | "unstored", missing: string[] = []) => row({ slack: { state, missing, channelUrl: "https://example.slack.com/archives/C1", messages: [] } as unknown as WorkerOverviewView["slack"] }, "slack");
  assert.equal(slack("ready").status, "Set up"); assert.equal(slack("unstored").tone, "warn"); assert.equal(slack("unset", ["A", "B"]).details[0].text, "2 settings missing");
  const mac = (seen: number, revokedAt: string | null = null) => ({ id: "m" + seen, name: "Mac", enrolledAt: ago(9000), lastSeenAt: ago(seen), revokedAt });
  assert.equal(row({ devices: [mac(1), mac(9000), mac(1, ago(1))] }, "macs").details[0].text, "2 Macs · 1 online");
  assert.equal(row({ devices: [mac(9000)] }, "macs").status, "Offline");
  const logistics = { state: "ready", today: "2026-12-23", accounts: [], settings: settingsStatus({}) } as unknown as WorkerOverviewView["logistics"];
  assert.equal(row({ logistics }, "settings").tone, "warn"); assert.equal(row({ logistics }, "ai").status, "Not set up");
});
test("the WhatsApp read: only accounts that list the founder, and no numbers, chats or names", async () => {
  const one = (over: Partial<PilotAccount>): PilotAccount => ({ id: "a", label: "Example outreach", providerKind: "linked_device", routingKey: "910000000001", ownerUserId: "me", viewerUserIds: ["me"],
    chatPolicy: { mode: "allowlist", numbers: ["910000000002"], groups: ["1@g.us"], names: { "910000000002": "Secret name" } }, consent: { grantedBy: "me", grantedAt: ago(1), scope: "x" }, retentionDays: 365, state: "active",
    createdAt: ago(9000), connector: { hasKey: true, state: "connected", seenAt: ago(1), connectedAt: ago(1) }, ...over });
  const store = { accounts: async () => [one({}), one({ label: "Not mine", viewerUserIds: ["other"] }), one({ connector: { hasKey: false, state: null, seenAt: null, connectedAt: null } }),
    one({ connector: { hasKey: true, state: "logged_out", seenAt: ago(1), connectedAt: ago(9) } }), one({ state: "revoked" })] } as unknown as PilotStore;
  const seen = await whatsappConnections(store, "me", new Date(now));
  assert.deepEqual(seen.map(item => item.state), ["on", "unset", "problem", "off"]); assert.equal(seen[0].tracked, 2);
  assert.ok(!/91000|g\.us|Secret/.test(JSON.stringify(seen)));
});
