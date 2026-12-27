/**
 * Pure helpers for "Connected chats" on Connections and the consent page (docs/architecture/hq-chat-connector.md).
 * Safe for the browser: no Node module, no secret.
 */

export type ChatConnectionView = { id: string; label: string | null; mine: boolean; app: string; runs: boolean; connectedAt: string; lastUsedAt: string | null };
/** ready: migration 011 is applied. unstored: it is not. unavailable: the database could not be read. */
export type ChatConnectionsView = { state: "ready" | "unstored" | "unavailable"; url: string; connections: ChatConnectionView[];
  /** Null until migration 013 is applied. */
  recaps?: ChatRecapView[] | null };

/** A recap a chat saved. Only one's own, and those the other founder shared. */
export type ChatRecapView = { id: string; title: string; recap: string; app: string; label: string | null; mine: boolean; shared: boolean; updatedAt: string };

/** What a founder agrees to, in the words of the consent page. The tests hold the tools to both lists. */
export const chatCan = [
  "Add a job draft, a decision, a question or a to-do to HQ, marked as coming from you in a chat, and write the steps of a to-do",
  "Read what is running or waiting, a job’s plan and result in short, open to-dos, recent decisions and map items",
  "Save a recap of the chat when you ask, and find and read recaps of your other chats, saved by a chat or imported on Research, or ones the other founder shared",
  "Store a file in HQ when you ask, by sending it to a one-time upload address, and list the files HQ stores: their titles, notes, names and sizes, never what is in them",
  "Read the Sales sheet, add a person to it and change a person’s line when you ask. It sees whether someone has an email address or a phone number, never which",
];
/** Only with "Allow, with queue and approve". */
export const chatRuns = [
  "Queue a job draft you added from a chat",
  "Read a whole plan to you and approve exactly that plan when you say so",
  "Pause, resume or cancel a job",
];
export const chatCannot = [
  "Confirm a job on the Mac. A person presses Run there. Only small jobs skip that, and only where someone at that Mac switched it on",
  "Merge anything, or open a pull request the approved plan didn’t include",
  "Change a rating, or edit or delete anything already in HQ, except a person’s line in Sales and how a to-do gets done",
  "Remove anyone from Sales, or change an address or a phone number that is already there",
  "Open, edit or delete a stored file",
  "See passwords, keys, Mac credentials, email addresses, WhatsApp chats, or anything in Logistics except the list of stored files",
];

export const chatName = (label: string | null) => label ? label.charAt(0).toUpperCase() + label.slice(1) : "A founder";
export const claudeCodeCommand = (url: string) => "claude mcp add --transport http --scope user threadflo-hq " + url;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** A shape check on what the connections API returned. */
export function readChatConnections(value: unknown): ChatConnectionsView | null {
  const input = value && typeof value === "object" ? value as Partial<ChatConnectionsView> : null;
  if (!input || !["ready", "unstored", "unavailable"].includes(input.state ?? "") || typeof input.url !== "string" || !input.url.startsWith("https://")) return null;
  const connections = Array.isArray(input.connections) ? input.connections.filter((item): item is ChatConnectionView => Boolean(item) &&
    typeof item.id === "string" && uuid.test(item.id) && typeof item.app === "string" && typeof item.connectedAt === "string") : [];
  const recaps = Array.isArray(input.recaps) ? input.recaps.filter((item): item is ChatRecapView => Boolean(item) && typeof item.id === "string" && uuid.test(item.id) &&
    typeof item.title === "string" && typeof item.recap === "string" && typeof item.app === "string" && typeof item.updatedAt === "string") : null;
  return { state: input.state!, url: input.url, connections, recaps };
}
