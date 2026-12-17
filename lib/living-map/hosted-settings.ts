// Kept free of database and SQLite imports: the auth route reads it.
export function hostedDatabaseSettings(environment: NodeJS.ProcessEnv = process.env) {
  const url = environment.THREADFLO_CONTROL_ROOM_DATABASE_URL;
  const ca = environment.THREADFLO_CONTROL_ROOM_DATABASE_CA;
  if (!url || !ca || !ca.includes("BEGIN CERTIFICATE")) return null;
  let host: string;
  try {
    const parsed = new URL(url);
    // Query parameters such as sslmode would override the verified TLS settings.
    if (!["postgres:", "postgresql:"].includes(parsed.protocol) || parsed.search || parsed.hash) return null;
    host = parsed.hostname;
  } catch { return null; }
  return { url, ca, host };
}
