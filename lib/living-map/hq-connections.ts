import type { WorkerOverviewView } from "./hq-work";
import { isOnline, relativeTime } from "./hq-work";

/**
 * Connections (docs/architecture/hq-connections.md): what HQ is connected to, what each connection may do, and where to
 * change it. Built from what the founder API already returns. Pure: safe for the browser. A status says only what HQ
 * knows: "Connected" means HQ heard from it, "Set up" means its settings are there and nothing was tried.
 */
export type WhatsAppConnection = { label: string; mine: boolean; state: "on" | "waiting" | "unset" | "problem" | "off"; problem: string | null; seenAt: string | null; 
  /** Null when the account keeps every chat except the excluded ones. */
  tracked: number | null };
export type ConnectionsView = { whatsapp: { state: "off" | "unavailable" | "ready"; accounts: WhatsAppConnection[] }; github: boolean };

export type Tone = "ok" | "warn" | "neutral";
export type ConnectionRow = { id: string; icon: string; name: string; does: string; status: string; tone: Tone; details: { text: string; warn?: boolean }[];
  action?: { label: string; href: string; external?: boolean } };
export type ConnectionGroup = { title: string; note?: string; rows: ConnectionRow[] };

const places = { whatsapp: "/internal/communication-pilot", macs: "/internal/control-room/map?area=work&macs=1", settings: "/internal/control-room/map?area=logistics#logistics-settings" };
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
    { title: "Conversations", note: "HQ never sends to a shop.", rows: [
      whatsapp(data.connections, now), slack(data),
      { id: "gmail", icon: "inbox", name: "Gmail", does: "Will read one label, Threadflo.", status: "Not built yet", tone: "neutral", details: [] },
      { id: "wispr", icon: "clipboard-pen", name: "Wispr Flow", does: "Will save the call notes you choose to a shop.", status: "Not built yet", tone: "neutral", details: [] },
    ] },
    { title: "Doing the work", rows: [
      { id: "macs", icon: "laptop", name: "Macs", does: "Run approved jobs with the agents chosen on each Mac.", status: online ? "Online" : macs.length ? "Offline" : "Not set up", tone: online ? "ok" : "neutral",
        details: macs.length ? [{ text: plural(macs.length, "Mac") + " · " + online + " online" }] : [], action: { label: macs.length ? "Manage" : "Set up", href: places.macs } },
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
