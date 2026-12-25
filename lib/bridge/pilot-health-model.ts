/** Pure summary of Bridge health per business, for the founders' pilot page. */

export type PilotHealthRows = {
  businesses: { id: string; name: string; isDemo: boolean }[];
  devices: { id: string; business_id: string; name: string; os: string; bridge_version: string | null; last_seen_at: string | null; revoked_at: string | null }[];
  connections: { id: string; business_id: string; provider: string; display_name: string; status: string; last_error_code: string | null; last_sync_at: string | null }[];
  printJobs: { business_id: string; status: string; error_code: string | null; quantity: number | null; labels_printed: number | null; created_at: string; completed_at: string | null }[];
  syncJobs: { business_id: string; status: string; error_code: string | null; direction: string | null; created_at: string; completed_at: string | null }[];
};

export type PilotHealth = {
  businessId: string;
  name: string;
  isDemo: boolean;
  /** Worst first: the founders read the top of the list. */
  state: "down" | "attention" | "healthy" | "idle";
  headline: string;
  computers: { id: string; name: string; os: string; version: string | null; online: boolean; lastSeenAt: string | null }[];
  accounting: { id: string; name: string; provider: string; status: string; problem: string | null; lastSyncAt: string | null }[];
  today: { labelsPrinted: number; printDone: number; printFailed: number; entriesDone: number; entriesFailed: number };
  week: { printDone: number; printFailed: number; entriesDone: number; entriesFailed: number };
  waiting: number;
  oldestWaitingAt: string | null;
  topProblems: { title: string; count: number }[];
};

const ONLINE_WINDOW_MS = 90_000;
const STUCK_MS = 5 * 60_000;
const WAITING = new Set(["queued", "claimed", "printing", "held", "running", "paused"]);
const ORDER = { down: 0, attention: 1, healthy: 2, idle: 3 } as const;

function startOfTodayIST(now: number) {
  const ist = new Date(now + 330 * 60_000);
  ist.setUTCHours(0, 0, 0, 0);
  return ist.getTime() - 330 * 60_000;
}

export function summarisePilots(rows: PilotHealthRows, now: number, describe: (code: string) => string = (code) => code): PilotHealth[] {
  const today = startOfTodayIST(now);
  const pilots = rows.businesses.map((business): PilotHealth => {
    const mine = <T extends { business_id: string }>(list: T[]) => list.filter((row) => row.business_id === business.id);
    const computers = mine(rows.devices).filter((d) => !d.revoked_at).map((d) => ({
      id: d.id, name: d.name, os: d.os, version: d.bridge_version,
      online: !!d.last_seen_at && now - Date.parse(d.last_seen_at) < ONLINE_WINDOW_MS,
      lastSeenAt: d.last_seen_at,
    })).sort((a, b) => (b.lastSeenAt || "").localeCompare(a.lastSeenAt || ""));
    const accounting = mine(rows.connections).map((c) => ({
      id: c.id, name: c.display_name, provider: c.provider, status: c.status,
      problem: c.status === "needs_attention" ? describe(c.last_error_code || "unknown") : null,
      lastSyncAt: c.last_sync_at,
    }));
    const prints = mine(rows.printJobs), syncs = mine(rows.syncJobs);
    const count = (list: { status: string; created_at: string; completed_at: string | null }[], status: string, since: number) =>
      list.filter((j) => j.status === status && Date.parse(j.completed_at || j.created_at) >= since).length;
    const waitingJobs = [...prints, ...syncs].filter((j) => WAITING.has(j.status));
    const oldestWaitingAt = waitingJobs.map((j) => j.created_at).sort()[0] ?? null;
    const problems = new Map<string, number>();
    for (const job of [...prints, ...syncs]) if (job.status === "failed") {
      const title = describe(job.error_code || "unknown");
      problems.set(title, (problems.get(title) || 0) + 1);
    }
    const todayStats = {
      labelsPrinted: prints.filter((j) => Date.parse(j.completed_at || j.created_at) >= today).reduce((sum, j) => sum + Number(j.labels_printed || 0), 0),
      printDone: count(prints, "completed", today), printFailed: count(prints, "failed", today),
      entriesDone: count(syncs, "completed", today), entriesFailed: count(syncs, "failed", today),
    };
    const anyOnline = computers.some((c) => c.online);
    const stuck = !!oldestWaitingAt && now - Date.parse(oldestWaitingAt) > STUCK_MS;
    const needing = accounting.filter((a) => a.problem).length;
    let state: PilotHealth["state"], headline: string;
    if (computers.length === 0) {
      state = accounting.length ? "attention" : "idle";
      headline = accounting.length ? "Accounting is connected but no computer is paired." : "No computer paired yet.";
    } else if (!anyOnline && waitingJobs.length > 0) {
      state = "down"; headline = `Computer offline with ${waitingJobs.length} ${waitingJobs.length === 1 ? "job" : "jobs"} waiting.`;
    } else if (anyOnline && stuck) {
      state = "down"; headline = `${waitingJobs.length} ${waitingJobs.length === 1 ? "job has" : "jobs have"} been waiting more than 5 minutes.`;
    } else if (needing > 0) {
      state = "attention"; headline = accounting.find((a) => a.problem)!.problem!;
    } else if (todayStats.printFailed + todayStats.entriesFailed > 0) {
      state = "attention"; headline = `${todayStats.printFailed + todayStats.entriesFailed} failed today.`;
    } else if (!anyOnline) {
      state = "idle"; headline = "Computer is offline. Nothing is waiting.";
    } else {
      state = "healthy"; headline = "Running.";
    }
    return {
      businessId: business.id, name: business.name, isDemo: business.isDemo, state, headline, computers, accounting,
      today: todayStats,
      week: { printDone: count(prints, "completed", 0), printFailed: count(prints, "failed", 0), entriesDone: count(syncs, "completed", 0), entriesFailed: count(syncs, "failed", 0) },
      waiting: waitingJobs.length, oldestWaitingAt,
      topProblems: [...problems].map(([title, n]) => ({ title, count: n })).sort((a, b) => b.count - a.count).slice(0, 3),
    };
  });
  return pilots.sort((a, b) => ORDER[a.state] - ORDER[b.state] || Number(a.isDemo) - Number(b.isDemo) || a.name.localeCompare(b.name));
}
