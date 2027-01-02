import type { Pool } from "pg";
import { problemRows, problemsStored } from "./store";
import type { ProblemsView } from "./view";

/** What the Problems page reads (docs/architecture/hq-problems.md): HQ's own table and nothing else. Never throws. */
export async function problemsPage(db: Pool | null, labels: (founder: string) => string | null = () => null): Promise<ProblemsView> {
  const empty = (state: ProblemsView["state"]): ProblemsView => ({ state, sample: false, problems: [] });
  if (!db) return empty("unavailable");
  try {
    if (!(await problemsStored(db))) return empty("unstored");
    return { state: "ready", sample: false, problems: await problemRows(db, labels) };
  } catch (error) {
    console.error("[hq-problems] view", (error as { code?: unknown })?.code ?? "unknown");
    return empty("unavailable");
  }
}
