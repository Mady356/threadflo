/**
 * Ask, the question box in Intelligence, is off unless the server is told otherwise.
 *
 * The server reads `INTELLIGENCE_ASK_ENABLED`. Only the exact value `1` turns Ask on.
 * Blank, missing or anything else keeps it off. It is not a `NEXT_PUBLIC_` value, so a
 * browser never reads it: the browser is told through the workspace bootstrap (`flags.ask`).
 *
 * Off means: a question is refused before any model call and before anything is saved.
 * Reports and the checks made from the shop's own records do not use Ask and stay on.
 */
import { START_FROM_FILES_SWITCH, startFromFilesOn } from "@/lib/threadflo/start-from-files-switch";

/** Reading a connected Shopify shop's orders, products and stock. The same switch lib/integrations/shopify/commerce-read.ts reads. */
export const SHOP_ORDERS_SWITCH = "THREADFLO_SHOPIFY_COMMERCE";

export const ASK_SWITCH = "INTELLIGENCE_ASK_ENABLED";

/** The one line staff see, and the refusal the server sends, while Ask is off. */
export const ASK_OFF_MESSAGE = "Ask is not switched on for this shop yet.";

export function askSwitchedOn(value: string | undefined = process.env.INTELLIGENCE_ASK_ENABLED) {
  return value?.trim() === "1";
}

/** What the workspace bootstrap tells the browser. */
export function workspaceFlags(env: Record<string, string | undefined> = process.env) {
  return { ask: askSwitchedOn(env[ASK_SWITCH]), startFromFiles: startFromFilesOn(env[START_FROM_FILES_SWITCH]), shopOrders: env[SHOP_ORDERS_SWITCH] === "1" };
}

/** Things the Intelligence workspace does for a chat: asking, attaching, proposals from an answer, and looking after chats. */
export const ASK_ACTIONS = [
  "create", "message", "attach", "analyse-document",
  "prepare", "prepare-due-date", "proposal", "refresh",
  "rename", "pin", "archive", "delete",
] as const;

/** Things that never use Ask: reports and the checks made from recorded data. */
export const ALWAYS_ON_ACTIONS = [
  "report", "save-report", "update-report", "delete-report", "rename-report",
  "insight-state", "insight-engagement",
] as const;

/** The refusal for an Intelligence action while Ask is off, or null when the action may go ahead. */
export function askRefusal(action: unknown, on = askSwitchedOn()) {
  if (on || !(ASK_ACTIONS as readonly unknown[]).includes(action)) return null;
  return { status: 403, body: { error: ASK_OFF_MESSAGE, askEnabled: false } } as const;
}
