/**
 * Why TallyPrime shows as unavailable, in shop words.
 *
 * Asks the connection health rules about one saved Tally connection and its paired
 * computer. Only what is known about the computer is said: one that has gone silent is
 * "not answering", never "off". What TallyPrime itself last replied (not open, another
 * company) is already on the screen as the connection error, so it is not said again.
 */
import { assessConnectionHealth } from "@/lib/agents/integrations/connection-health";
import { businessDateAt, DEFAULT_BUSINESS_TIMEZONE } from "@/lib/threadflo/business-calendar";

export type TallyConnectionFacts = {
  id: string;
  status: string;
  lastSyncAt: string | null;
  lastErrorCode: string | null;
  device: { id: string; lastSeenAt: string | null; revoked: boolean };
};
export type TallyReasonView = { title: string; message: string };

const time = new Intl.DateTimeFormat("en-IN", { timeZone: DEFAULT_BUSINESS_TIMEZONE, hour: "numeric", minute: "2-digit", hour12: true });
/** "today at 6:10 pm", "yesterday at 6:10 pm", "on 20 Dec at 6:10 pm", all in India time. */
export function whenSeen(at: string, now: string): string {
  const seen = businessDateAt(at), today = businessDateAt(now);
  const clock = time.format(new Date(at)).replace(/\s+/g, " ").toLowerCase();
  const days = Math.round((Date.parse(today) - Date.parse(seen)) / 86_400_000);
  const date = new Date(`${seen}T00:00:00Z`).toLocaleDateString("en-GB", {
    timeZone: "UTC", day: "numeric", month: "short", ...(seen.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }),
  }).replace("Sept", "Sep");
  return `${days <= 0 ? "today" : days === 1 ? "yesterday" : `on ${date}`} at ${clock}`;
}

export function tallyReason(facts: TallyConnectionFacts, now: string): TallyReasonView | null {
  const { device } = facts;
  const found = assessConnectionHealth({
    schemaVersion: 1,
    businessId: "shop",
    observedAt: now,
    connections: [{
      id: facts.id, provider: "tally", statusSource: "erp_connection", status: facts.status,
      lastSuccessfulSyncAt: facts.lastSyncAt, lastErrorCode: facts.lastErrorCode,
      bridge: { deviceId: device.id, lastHeartbeatAt: device.lastSeenAt, revoked: device.revoked },
    }],
  }).connections[0]?.findings ?? [];
  const has = (...codes: string[]) => found.some((finding) => codes.includes(finding.reasonCode));

  if (has("bridge_device_revoked"))
    return { title: "This computer was removed", message: "Connect the shop computer again in Threadflo Bridge." };
  if (has("bridge_offline", "bridge_heartbeat_stale") && device.lastSeenAt)
    return { title: "The shop computer is not answering", message: `Last seen ${whenSeen(device.lastSeenAt, now)}. Check it is on and Threadflo Bridge is running.` };
  // The rules also use this code for a time they cannot read. Say it only when none was ever saved.
  if (has("bridge_heartbeat_never_seen") && device.lastSeenAt === null)
    return { title: "The shop computer has not connected yet", message: "Open Threadflo Bridge on that computer." };
  return null;
}
