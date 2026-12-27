import { after, NextRequest, NextResponse } from "next/server";
import { atlas } from "./atlas";
import { cloudConfig } from "./hq-cloud-config";
import { componentRegistry } from "./component-workspace-server";
import { slackConfig, type MatchItem, type SlackConfig } from "./hq-slack";
import { gatewayModel, gatewayToken, gatewayUnderstand, notesApi, notesBodyLimit, slackFounders, type NoteItem, type NotesOptions, type SlackFounders,
  type SlackAnswer } from "./hq-slack-notes";
import { pictureReader } from "./hq-picture";
import { filesConfig, filesMissing, filesStorage } from "./hq-files-storage";
import { slackFileReader, storeSlackFiles } from "./hq-files-slack";
import { commandTask, pressed, type PlansDeps } from "./hq-slack-plans";
import { announce, founderAccount, founderOf, kickCloud, stepsSoon, workerDatabase, workerReply } from "./hq-worker-http";
import { origin as repository } from "@/scripts/engineering-control-plane/phase4/workspace-policy.mjs";
import type { Pool } from "pg";

/** The map's items as a founder knows them: the id and the name shown on the map. The model may pick only these. */
export const noteItems = (): NoteItem[] => componentRegistry().components.map(item => ({ id: item.id, name: atlas[item.id]?.name ?? item.name }));

/** The map's items with the names a founder would write: the registry name and the name shown on the map. */
export const matchItems = (): MatchItem[] => componentRegistry().components.map(item => ({ id: item.id, names: [item.name, atlas[item.id]?.name ?? ""].filter(Boolean) }));

/** What tasks in Slack threads need from this request: the founders and their HQ accounts, the model, the deployed commit. */
export function plansDeps(db: Pool, config: SlackConfig, founders: SlackFounders, oidc: string | null): PlansDeps {
  const items = noteItems(), token = gatewayToken(process.env, oidc), bucket = filesConfig();
  return { config, founders, items, match: matchItems(), send: notesApi(config),
    files: input => storeSlackFiles(db, input, { config, storage: bucket && filesStorage(bucket), missing: filesMissing(), read: slackFileReader(config), match: matchItems() }), pin: { repository, baseline: componentRegistry().revision },
    understand: token ? gatewayUnderstand({ token, model: gatewayModel(), items, founders: [...founders.values()], today: new Date().toISOString().slice(0, 10) }) : null,
    account: founderAccount, label: founderOf, tell: notice => announce(db, notice), cloud: Boolean(cloudConfig()), picture: pictureReader(config).check };
}

type Answer = (db: Pool, config: SlackConfig, raw: string, headers: { timestamp: string | null; signature: string | null }, options: NotesOptions) => Promise<SlackAnswer>;

/**
 * A Slack request for notes (`/hq` or the "Send to HQ" shortcut), signed by Slack and checked by `answer`. Exists only on
 * the hosted HQ with Slack set up; elsewhere 404. Slack gets its answer at once; reading, the model call and the reply
 * in the channel run afterwards (`after()`).
 */
export function slackNotesRoute(answer: Answer) {
  return async (req: NextRequest) => {
    const config = slackConfig();
    let db: ReturnType<typeof workerDatabase> = null;
    try { db = config && workerDatabase(req); } catch { return workerReply({ error: "workspace_unavailable" }, 503); }
    if (!config || !db) return workerReply({ error: "not_found" }, 404);
    if (Number(req.headers.get("content-length") ?? 0) > notesBodyLimit) return workerReply({ error: "too_large" }, 413);
    try {
      const raw = await req.text();
      const founders = slackFounders();
      // An AI Gateway key when set, else this deployment's OIDC token (Vercel passes it with each request).
      const token = gatewayToken(process.env, req.headers.get("x-vercel-oidc-token"));
      const items = noteItems();
      const understand = token && founders ? gatewayUnderstand({ token, model: gatewayModel(), items, founders: [...founders.values()],
        today: new Date().toISOString().slice(0, 10) }) : null;
      const result = await answer(db, config, raw, { timestamp: req.headers.get("x-slack-request-timestamp"), signature: req.headers.get("x-slack-signature") },
        { ...(founders && { plans: { command: task => commandTask(db, task, plansDeps(db, config, founders, req.headers.get("x-vercel-oidc-token"))),
          action: payload => pressed(db, payload, plansDeps(db, config, founders, req.headers.get("x-vercel-oidc-token"))) } }), founders, send: notesApi(config), understand, items: () => items, later: task => { const all = async () => { try { return await task(); } finally { kickCloud(db); await stepsSoon(db, req); } }; try { after(all); } catch { void all(); } } });
      // Slack closes a form on an empty 200.
      return result.body === null ? new NextResponse(null, { status: result.status }) : workerReply(result.body, result.status);
    } catch (error) {
      // The failure class only. Message text, user ids and secrets never reach the log.
      console.error("[hq-slack-notes] unavailable", (error as { code?: unknown })?.code ?? (error instanceof Error ? error.name : "unknown"));
      return workerReply({ error: "workspace_unavailable" }, 503);
    }
  };
}
