import type { WorkerOverviewView } from "./hq-work";
import { isOnline, relativeTime } from "./hq-work";
import { mailboxStatus, type MailboxView } from "../hq-mail/view";

/**
 * Connections (docs/architecture/hq-connections.md): what HQ is connected to, what each connection may do, and where to
 * change it. Built from what the founder API already returns. Pure: safe for the browser. A status says only what HQ
 * knows: "Connected" means HQ heard from it, "Set up" means its settings are there and nothing was tried.
 */
export type WhatsAppConnection = { label: string; mine: boolean; state: "on" | "waiting" | "unset" | "problem" | "off"; problem: string | null; seenAt: string | null; 
  /** Null when the account keeps every chat except the excluded ones. */
  tracked: number | null };
/** Missing from an answer means HQ could not tell. */
export type GmailConnection = { state: "ready" | "unstored" | "unavailable"; mailboxes: MailboxView[] };
export type ConnectionsView = { gmail?: GmailConnection; whatsapp: { state: "off" | "unavailable" | "ready"; accounts: WhatsAppConnection[] }; github: boolean };

export type Tone = "ok" | "warn" | "neutral";
export type ConnectionRow = { id: string; icon: string; name: string; does: string; status: string; tone: Tone; details: { text: string; warn?: boolean }[];
  action?: { label: string; href: string; external?: boolean } };
export type ConnectionGroup = { title: string; note?: string; rows: ConnectionRow[] };

const places = { whatsapp: "/internal/communication-pilot", macs: "/internal/control-room/map?area=work&macs=1", settings: "/internal/control-room/map?area=logistics#logistics-settings", gmail: "/internal/control-room/map?area=gmail" };
const plural = (n: number, one: string) => n + " " + one + (n === 1 ? "" : "s");
const unknown = { status: "Couldn’t check", tone: "warn" as Tone };

function whatsapp(view: ConnectionsView | undefined, now: number): ConnectionRow {
  const row = { id: "whatsapp", icon: "message-circle", name: "WhatsApp", does: "Reads only the chats and groups the number’s owner chooses.", details: [] };
  if (!view || view.whatsapp.state === "unavailable") return { ...row, ...unknown };
  if (view.whatsapp.state === "off") return { ...row, status: "Off on this HQ", tone: "neutral" };
  const accounts = view.whatsapp.accounts;
  // The WhatsApp page opens only for a founder an account lists, so there is no link without one.
  if (!accounts.length) return { ...row, status: "Not set up", tone: "neutral", details: [{ text: "No number is shared with you yet." }] };
  const live = accounts.filter(account => account.state !== "off");
  const problem = live.some(account => account.state === "problem"), ready = live.length > 0 && live.every(account => account.state === "on");
  const said = (account: WhatsAppConnection) => account.state === "on" ? (account.tracked === null ? "Every chat except excluded ones" : plural(account.tracked, "chat") + " tracked") + (account.seenAt ? " · heard " + relativeTime(account.seenAt, now) : "")
    : account.state === "problem" ? account.problem ?? "Needs its owner" : account.state === "waiting" ? "Waiting for the Mac to link" : account.state === "unset" ? "No Mac linked yet" : "Turned off";
  return { ...row, status: problem ? "Needs a look" : ready ? "Connected" : live.length ? "Not finished" : "Off", tone: problem ? "warn" : ready ? "ok" : "neutral",
    details: accounts.map(account => ({ text: account.label + " · " + said(account), ...(account.state === "problem" && { warn: true }) })),
    action: { label: live.some(account => account.mine) ? "Manage" : "Open", href: places.whatsapp } };
}

function gmail(view: GmailConnection | undefined, now: number): ConnectionRow {
  const row = { id: "gmail", icon: "inbox", name: "Gmail", does: "Reads only conversations with the label Threadflo.", details: [] };
  if (!view || view.state === "unavailable") return { ...row, ...unknown };
  if (view.state === "unstored") return { ...row, status: "Not set up", tone: "neutral", details: [{ text: "HQ’s database needs its Gmail tables first (016_mail.sql)." }], action: { label: "Open", href: places.gmail } };
  const boxes = view.mailboxes.map(box => ({ box, ...mailboxStatus(box, now) }));
  const status = boxes.some(item => item.tone === "warn") ? "Needs a look" : boxes.some(item => item.tone === "ok") ? "Connected" : boxes.length ? "Not finished" : "Not set up";
  return { ...row, status, tone: status === "Needs a look" ? "warn" : status === "Connected" ? "ok" : "neutral",
    details: boxes.map(({ box, problem }) => ({ text: (box.address ?? "New mailbox") + " · " + (problem ?? (box.seenAt ? plural(box.conversations, "conversation") + " · read " + relativeTime(box.seenAt, now) : "Waiting for the script")), ...(problem && { warn: true }) })),
    action: { label: view.mailboxes.some(box => box.mine) ? "Open" : "Set up", href: places.gmail } };
}

function slack(data: WorkerOverviewView): ConnectionRow {
  const row = { id: "slack", icon: "hash", name: "Slack", does: "Posts updates in the founders’ channel and keeps what you send to HQ.", details: [] };
  const view = data.slack;
  if (!view) return { ...row, ...unknown };
  if (view.state === "ready") return { ...row, status: "Set up", tone: "ok", ...(view.channelUrl && { action: { label: "Open Slack", href: view.channelUrl, external: true } }) };
  if (view.state === "unstored") return { ...row, status: "Needs a look", tone: "warn", details: [{ text: "HQ’s database is missing its Slack table (migration 005).", warn: true }] };
  return { ...row, status: "Not set up", tone: "neutral", ...(view.missing.length && { details: [{ text: plural(view.missing.length, "setting") + " missing" }], action: { label: "See settings", href: places.settings } }) };
}

export function connectionGroups(data: WorkerOverviewView, now = Date.now()): ConnectionGroup[] {
  const macs = data.devices.filter(device => !device.revokedAt), online = macs.filter(device => isOnline(device, now)).length;
  const settings = data.logistics?.settings, missing = settings?.filter(setting => setting.status === "missing").length ?? 0;
  const ai = settings?.some(setting => (setting.name === "AI_GATEWAY_API_KEY" || setting.name === "VERCEL_OIDC_TOKEN") && setting.status === "set");
  const github = data.connections?.github;
  return [
    { title: "Conversations", note: "HQ sends to a shop only when a founder presses Send on an email reply in Sales.", rows: [
      whatsapp(data.connections, now), slack(data),
      gmail(data.connections?.gmail, now),
      // Wispr Flow connects to Claude or ChatGPT, not to HQ, so HQ never knows whether it is there.
      { id: "wispr", icon: "clipboard-pen", name: "Wispr Flow", does: "Claude or ChatGPT reads your call notes and saves the ones you ask for to HQ.", status: "Through a chat", tone: "neutral", details: [] },
    ] },
    { title: "Doing the work", rows: [
      { id: "chats", icon: "messages-square", name: "Claude, ChatGPT & Gemini", does: "Your chats read HQ and add to it.", status: "See Connected chats", tone: "neutral", details: [] },
      { id: "macs", icon: "laptop", name: "Macs", does: "Run approved jobs with the agents chosen on each Mac.", status: online ? "Online" : macs.length ? "Offline" : "Not set up", tone: online ? "ok" : "neutral",
        details: macs.length ? [{ text: plural(macs.length, "Mac") + " · " + online + " online" }] : [], action: { label: macs.length ? "Manage" : "Set up", href: places.macs } },
      { id: "cloud", icon: "monitor", name: "Claude in the cloud", does: "Plans and builds jobs you send to the cloud, with no Mac.", ...(data.cloud === undefined ? unknown : { status: data.cloud ? "Set up" : "Not set up", tone: data.cloud ? "ok" : "neutral" }), details: [] },
      { id: "ai", icon: "bot", name: "AI for notes", does: "Reads the notes you send to HQ. It is not given WhatsApp chats.", ...(settings ? { status: ai ? "Set up" : "Not set up", tone: ai ? "ok" : "neutral" } : unknown), details: [] },
    ] },
    { title: "What HQ runs on", rows: [
      // This page's data came from it a moment ago.
      { id: "database", icon: "layers", name: "HQ database", does: "Everything HQ keeps.", status: "Connected", tone: "ok", details: [] },
      { id: "github", icon: "git-pull-request", name: "GitHub", does: "HQ reads pull requests. Each Mac uses its own GitHub sign-in to open and merge them.",
        ...(github === undefined ? unknown : { status: github ? "Set up" : "Not set up", tone: github ? "ok" : "neutral" }), details: [] },
      { id: "settings", icon: "key-round", name: "Keys & settings", does: "Only whether each one is there. HQ never shows a value.",
        ...(settings ? { status: missing ? "Needs a look" : "All there", tone: missing ? "warn" : "ok" } : unknown), details: missing ? [{ text: plural(missing, "setting") + " missing", warn: true }] : [],
        action: { label: "Open", href: places.settings } },
    ] },
  ];
}
