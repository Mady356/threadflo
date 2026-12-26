import { plural, timeAgo } from "./format";
import type { DeviceView, OverviewView, PrinterView } from "./types";

/**
 * What a shop owner should know about Bridge right now, in plain words, for
 * the Threadflo app (More → Settings → Bridge). Derived only from views the
 * service already builds, so it never reads the database or changes anything.
 */
export type BridgeNotice = {
  id: string;
  tone: "healthy" | "attention" | "error";
  title: string;
  body: string;
};

export type BridgeAttentionInput = {
  overview: Pick<OverviewView, "jobs" | "failures" | "incoming" | "erpConnections">;
  devices: Pick<DeviceView, "id" | "name" | "online" | "lastSeenAt">[];
  printers: Pick<PrinterView, "id" | "name" | "deviceId" | "online" | "statusDetail">[];
  /** Held print requests; `overview.incoming` is empty in status-only reads. */
  heldRequests?: number;
};

const MAX_NOTICES = 6;

export function bridgeAttention(input: BridgeAttentionInput, now = Date.now()): BridgeNotice[] {
  const { overview, devices, printers } = input;
  if (devices.length === 0) return [];
  const notices: BridgeNotice[] = [];
  const onlineIds = new Set(devices.filter((d) => d.online).map((d) => d.id));
  const waiting = overview.jobs.pending;

  if (onlineIds.size === 0) {
    const latest = [...devices].sort((a, b) => (b.lastSeenAt || "").localeCompare(a.lastSeenAt || ""))[0];
    const seen = latest.lastSeenAt ? `It was last online ${timeAgo(latest.lastSeenAt, now)}.` : "It has not come online yet.";
    notices.push({
      id: "devices-offline",
      tone: "error",
      title: devices.length === 1 ? `${latest.name} is offline` : "Your shop computers are offline",
      body: `${waiting > 0 ? `${plural(waiting, "job")} ${waiting === 1 ? "is" : "are"} waiting. ` : ""}${seen} Turn the computer on and check its internet. If Bridge does not open by itself, open it. It carries on from where it stopped.`,
    });
  } else {
    for (const device of devices.filter((d) => !d.online)) {
      notices.push({
        id: `device-offline:${device.id}`,
        tone: "attention",
        title: `${device.name} is offline`,
        body: `${device.lastSeenAt ? `It was last online ${timeAgo(device.lastSeenAt, now)}.` : "It has not come online yet."} Printers and accounting on that computer wait until it is back.`,
      });
    }
  }

  // A printer on an offline computer is already explained by the computer's notice.
  for (const printer of printers.filter((p) => !p.online && onlineIds.has(p.deviceId))) {
    notices.push({
      id: `printer:${printer.id}`,
      tone: "error",
      title: `${printer.name} is not printing`,
      body: `${printer.statusDetail ? `${printer.statusDetail.replace(/\.$/, "")}. ` : ""}Check that it is switched on, has labels or paper, and its cable is plugged in.`,
    });
  }

  for (const connection of overview.erpConnections ?? []) {
    if (connection.status !== "needs_attention" || !connection.error) continue;
    notices.push({
      id: `erp:${connection.id}`,
      tone: "error",
      title: connection.error.title,
      body: connection.error.body,
    });
  }

  const held = input.heldRequests ?? overview.incoming.length;
  if (held > 0) {
    notices.push({
      id: "held",
      tone: "attention",
      title: `${held.toLocaleString("en-IN")} large label ${held === 1 ? "request is" : "requests are"} waiting for a check`,
      body: "Open Threadflo Bridge on the shop computer and press Print to let it through.",
    });
  }

  for (const failure of overview.failures) {
    if (!failure.error) continue;
    notices.push({
      id: `job:${failure.source}:${failure.id}`,
      tone: "error",
      title: failure.error.title,
      body: `${failure.subtitle ? `${failure.title} · ${failure.subtitle}. ` : `${failure.title}. `}${failure.error.body}`,
    });
  }

  if (notices.length === 0) {
    return [{
      id: "healthy",
      tone: "healthy",
      title: "Everything is running",
      body: waiting > 0
        ? `${plural(waiting, "job")} in progress.`
        : "Labels print and accounting entries go through without anyone opening Bridge.",
    }];
  }
  return notices.slice(0, MAX_NOTICES);
}
