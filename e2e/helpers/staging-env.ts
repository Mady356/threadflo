import { readFileSync } from "node:fs";
import path from "node:path";

/** Load `.env.local.staging` (preferred) or `env.local.staging` into process.env. */
export function loadStagingEnv(): string | null {
  const candidates = [".env.local.staging", "env.local.staging"];
  for (const file of candidates) {
    try {
      const raw = readFileSync(path.join(process.cwd(), file), "utf8");
      for (const line of raw.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
        const eq = trimmed.indexOf("=");
        const key = trimmed.slice(0, eq).trim();
        let value = trimmed.slice(eq + 1).trim();
        if (
          (value.startsWith("\"") && value.endsWith("\""))
          || (value.startsWith("'") && value.endsWith("'"))
        ) {
          value = value.slice(1, -1);
        }
        if ((key.includes("KEY") || key.includes("ANON")) && value.includes("eyJ") && !value.startsWith("eyJ")) {
          value = value.slice(value.indexOf("eyJ"));
        }
        if (!process.env[key]) process.env[key] = value;
      }
      const url = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
      const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";
      if (anon.startsWith("eyJ")) {
        try {
          const payload = JSON.parse(
            Buffer.from(anon.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"),
          );
          const ref = String(payload.ref || "");
          if (ref && url && !url.includes(ref)) {
            process.env.NEXT_PUBLIC_SUPABASE_URL = `https://${ref}.supabase.co`;
          }
          if (
            ref
            && (!process.env.SATVASEEKR_EXPECTED_DB_HINT
              || process.env.SATVASEEKR_EXPECTED_DB_HINT === "YOUR_STAGING_PROJECT_REF")
          ) {
            process.env.SATVASEEKR_EXPECTED_DB_HINT = ref;
          }
        } catch {
          /* ignore */
        }
      }
      return file;
    } catch {
      /* try next */
    }
  }
  return null;
}

/** True when staging Supabase + a reachable app base URL are configured. */
export function stagingReady(): boolean {
  loadStagingEnv();
  return Boolean(
    process.env.NEXT_PUBLIC_OPERATIONAL_BACKEND === "supabase"
    && process.env.NEXT_PUBLIC_SUPABASE_URL
    && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    && process.env.SUPABASE_SERVICE_ROLE_KEY
    && (process.env.STAGING_BASE_URL || process.env.PLAYWRIGHT_BASE_URL),
  );
}
