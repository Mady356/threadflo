/** Full application migration chain on a throwaway PostgreSQL cluster (never a hosted project). */
import { readdir } from "node:fs/promises";
import { PLATFORM, migrationText, startCluster, type Cluster } from "../vision-real-schema-harness";

const DIR = new URL("../../supabase/migrations/", import.meta.url);

export async function installChain(label: string, extra: string[] = []): Promise<Cluster> {
  const c = await startCluster(`po_${label}`);
  if (typeof c === "string") throw Error(`BLOCKED: ${c}`);
  try {
    await c.client.query(PLATFORM);
    const names = (await readdir(DIR)).filter(n => /^\d+_.*\.sql$/.test(n)).sort();
    for (const name of names) {
      try { await c.client.query(await migrationText({ name, url: new URL(name, DIR) })); }
      catch (e) { throw Error(`${name}: ${(e as Error).message}`); }
    }
    for (const sql of extra) await c.client.query(sql);
    return c;
  } catch (e) { await c.stop(); throw e; }
}
