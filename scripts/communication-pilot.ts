/**
 * WhatsApp outreach admin for HQ. Talks to HQ's own database (supabase/hq/009_whatsapp.sql)
 * through THREADFLO_HQ_ADMIN_DATABASE_URL, set for the one command and never saved.
 * Read-only towards WhatsApp, except `meta-request-history`, which asks Meta once to
 * start the coexistence history sync and needs --confirm. Account and founder ids are HQ's.
 *
 *   npm run communication-pilot -- add-account --provider meta --label "Advik outreach" --routing-key <phone_number_id> \
 *       --owner <user uuid> --viewers <uuid,uuid> --mode denylist --numbers 9198xxxxxxx --consent-by "Advik" --scope "..."
 *   npm run communication-pilot -- set-policy <account id> --mode allowlist --numbers 9198...,9199... [--groups id@g.us]
 *   npm run communication-pilot -- track <account id> <number> [--name Anita]   # allowlist: add one contact and read its past messages
 *   npm run communication-pilot -- untrack <account id> <number>    # remove one contact and delete what was stored
 *   npm run communication-pilot -- periskope-history <account id>
 *   npm run communication-pilot -- meta-request-history <account id> --confirm
 *   npm run communication-pilot -- purge
 *   npm run communication-pilot -- revoke <account id>
 *   npm run communication-pilot -- delete <account id> --confirm
 *   npm run communication-pilot -- export <account id> <file.json>
 *   npm run communication-pilot -- list
 */
import { writeFile } from "node:fs/promises";
import { Pool } from "pg";
import { chatAllowed, describePolicy, parsePolicy } from "@/lib/communication-pilot/policy";
import { loadAccountView, providerFor, pullPeriskopeHistory, trackNumber, untrackNumber } from "@/lib/communication-pilot/service";
import { SqlPilotStore } from "@/lib/communication-pilot/store";
import { currentText } from "@/lib/communication-lab/intelligence";
import { graphVersion } from "@/lib/communications/providers/cloud";

const [command, ...rest] = process.argv.slice(2);
const flags = new Map<string, string>();
const positional: string[] = [];
for (let i = 0; i < rest.length; i++) {
  if (rest[i].startsWith("--")) {
    const next = rest[i + 1];
    if (next === undefined || next.startsWith("--")) flags.set(rest[i].slice(2), "true");
    else flags.set(rest[i].slice(2), rest[++i]);
  } else positional.push(rest[i]);
}
const list = (name: string) => (flags.get(name) ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const need = (name: string) => {
  const v = flags.get(name);
  if (!v || v === "true") throw Error(`--${name} is required`);
  return v;
};

async function main() {
  // HQ's database: an admin connection string for this one command, never stored (the app uses the runtime login).
  const url = process.env.THREADFLO_HQ_ADMIN_DATABASE_URL;
  if (!url) throw Error("Set THREADFLO_HQ_ADMIN_DATABASE_URL to HQ's database for this command only");
  const loopback = ["127.0.0.1", "localhost"].includes(new URL(url).hostname);
  const db = new Pool({ connectionString: url, max: 1, ...(loopback ? {} : { ssl: { rejectUnauthorized: true, ca: process.env.THREADFLO_HQ_DATABASE_CA || undefined } }) });
  const store = new SqlPilotStore(db);
  try {
    await run(db, store);
  } finally {
    await db.end();
  }
}

async function run(db: Pool, store: SqlPilotStore) {
  const account = async (id: string | undefined) => {
    const found = (await store.accounts()).find((a) => a.id === id);
    if (!found) throw Error(`No pilot account ${id ?? "(missing id)"}`);
    return found;
  };

  switch (command) {
    case "list":
      for (const a of await store.accounts()) console.log(`${a.id}  ${a.providerKind}  ${a.state}  ${a.label}  — ${describePolicy(a.chatPolicy)}; ${a.viewerUserIds.length} viewer(s)`);
      return;

    case "add-account": {
      const provider = ({ meta: "meta_cloud_api", periskope: "periskope", mac: "linked_device" } as const)[need("provider")] ?? null;
      if (!provider) throw Error("--provider must be meta, periskope or mac");
      const owner = need("owner");
      const policy = parsePolicy({ mode: need("mode"), numbers: list("numbers"), groups: list("groups") });
      const viewers = [...new Set([owner, ...list("viewers")].map((v) => v.toLowerCase()))];
      const { rows: [row] } = await db.query(
        `insert into threadflo_hq.whatsapp_accounts (label, provider_kind, routing_key, owner_user_id, viewer_user_ids, chat_policy, consent, retention_days)
         values ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::jsonb, $8) returning id`,
        [need("label"), provider, need("routing-key").replace(/\D/g, ""), owner.toLowerCase(), JSON.stringify(viewers), JSON.stringify(policy),
          JSON.stringify({ grantedBy: need("consent-by"), grantedAt: new Date().toISOString(), scope: need("scope") }), Number(flags.get("retention") ?? 365)]);
      console.log(`Added ${row.id}: ${describePolicy(policy)}`);
      if (provider === "periskope" && policy.mode === "denylist") console.warn("Warning: a denylist stores every chat except the listed numbers. For a personal number, use --mode allowlist and add contacts with `track`.");
      return;
    }

    case "set-policy": {
      const a = await account(positional[0]);
      const policy = parsePolicy({ mode: need("mode"), numbers: list("numbers"), groups: list("groups") });
      await store.setPolicy(a.id, policy);
      // A chat the new policy no longer allows is removed now, not just hidden.
      const stored = (await store.events(a.id)).flatMap((r) => (r.event.type === "message" ? [r.event] : []));
      const drop = [...new Set(stored.filter((e) => !chatAllowed(policy, e)).map((e) => e.providerConversationId))];
      let removed = 0;
      for (const key of drop) removed += await store.forgetChat(a.id, key);
      console.log(`Policy now: ${describePolicy(policy)}. Removed ${drop.length} chat(s), ${removed} stored event(s).`);
      return;
    }

    case "track": {
      const a = await account(positional[0]);
      const r = await trackNumber(store, a, positional[1] ?? "", undefined, flags.get("name"));
      console.log(`Tracking ${r.phone}.${r.history ? ` Read ${r.history.kept} past message(s) in ${r.history.pages} page(s)${r.history.complete ? "" : "; more remain, run again"}.` : ""}`);
      return;
    }

    case "untrack": {
      const a = await account(positional[0]);
      console.log(`Stopped tracking; deleted ${await untrackNumber(store, a, positional[1] ?? "")} stored event(s) from that chat.`);
      return;
    }

    case "periskope-history": {
      const a = await account(positional[0]);
      if (a.chatPolicy.mode !== "allowlist") throw Error("History is pulled only for chats an allowlist names. With a denylist, Periskope history is not read.");
      console.log(JSON.stringify(await pullPeriskopeHistory(store, a, providerFor(a))));
      return;
    }

    case "meta-request-history": {
      const a = await account(positional[0]);
      if (a.providerKind !== "meta_cloud_api") throw Error("Not a Meta account");
      if (flags.get("confirm") !== "true") throw Error("This asks Meta to start the one-time history sync (allowed once, within 24 h of onboarding). Rerun with --confirm.");
      const token = process.env.THREADFLO_HQ_WHATSAPP_META_ACCESS_TOKEN;
      if (!token) throw Error("THREADFLO_HQ_WHATSAPP_META_ACCESS_TOKEN is not set");
      for (const sync_type of ["smb_app_state_sync", "history"]) {
        const response = await fetch(`https://graph.facebook.com/${graphVersion()}/${a.routingKey}/smb_app_data`, {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: JSON.stringify({ messaging_product: "whatsapp", sync_type }),
        });
        const body = (await response.json().catch(() => ({}))) as { request_id?: string; error?: { message?: string } };
        console.log(`${sync_type}: ${response.status} ${body.request_id ? `request_id ${body.request_id} (keep this for Meta support)` : body.error?.message ?? ""}`);
      }
      return;
    }

    case "purge": {
      const { rows } = await db.query<{ account_id: string; deleted: number }>("select * from threadflo_hq.whatsapp_purge_expired($1)", [new Date().toISOString()]);
      console.log(rows.length ? rows.map((r) => `${r.account_id}: ${r.deleted} event(s) past retention deleted`).join("\n") : "Nothing past retention.");
      return;
    }

    case "revoke": {
      const a = await account(positional[0]);
      await db.query("update threadflo_hq.whatsapp_accounts set state = 'revoked', revoked_at = now() where id = $1", [a.id]);
      console.log(`Revoked ${a.id}: no new events are stored. Also disconnect on the provider side (${providerFor(a).kind === "meta_cloud_api" ? "WhatsApp Business app and Meta Business Manager" : "WhatsApp > Linked devices, and Periskope if it is used"}). Stored data stays until \`delete\`.`);
      return;
    }

    case "delete": {
      const a = await account(positional[0]);
      if (flags.get("confirm") !== "true") throw Error("Deletes the account and everything stored for it. Rerun with --confirm.");
      console.log(`Deleted ${a.id} and ${(await db.query<{ n: number }>("select threadflo_hq.whatsapp_delete_account($1) as n", [a.id])).rows[0].n} stored event(s).`);
      return;
    }

    case "export": {
      const a = await account(positional[0]);
      const file = positional[1];
      if (!file) throw Error("Give an output file");
      const { engine, view, outreach } = await loadAccountView(store, a, new Date());
      const identity = new Map(view.identities.map((i) => [i.id, i]));
      const out = {
        exportedAt: new Date().toISOString(),
        account: { id: a.id, label: a.label, provider: a.providerKind, policy: a.chatPolicy, consent: a.consent },
        outreach,
        conversations: view.conversations.map((c) => ({
          id: c.id,
          kind: c.kind,
          title: c.title,
          messages: engine.conversationMessages(view.accounts[0].merchantId, c.id).map((m) => ({
            id: m.id,
            sentAt: m.sentAt,
            from: identity.get(m.senderId)?.isBusiness ? "us" : identity.get(m.senderId)?.phone ?? null,
            state: m.state,
            text: m.state === "deleted" ? null : currentText(m),
            media: m.body.type === "media",
          })),
        })),
      };
      await writeFile(file, JSON.stringify(out, null, 2), { mode: 0o600 });
      console.log(`Wrote ${file}: ${out.conversations.length} chat(s). It contains message text: keep it private and out of git.`);
      return;
    }

    default:
      throw Error(`Unknown command ${command ?? "(none)"}. See the header of scripts/communication-pilot.ts.`);
  }
}

main().then(() => process.exit(0), (error) => {
  console.error((error as Error).message);
  process.exit(1);
});
