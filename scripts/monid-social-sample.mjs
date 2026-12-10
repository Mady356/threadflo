// Run inside the test environment that owns MONID_API_KEY.
import { sampleSocialSearch } from "../lib/intelligence/monid-social-sample.mjs";

function findRows(data) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== "object") return undefined;
  for (const key of ["posts", "videos", "results", "items", "data"]) {
    const rows = findRows(data[key]);
    if (rows) return rows;
  }
}

// Print field coverage and a small public sample for review. Keep the full
// provider response in memory and preserve unknown response shapes.
for (const platform of ["reddit", "youtube", "tiktok"]) {
  try {
    const { data, ...run } = await sampleSocialSearch(platform, process.env.MONID_API_KEY);
    const rows = findRows(data);
    const records = rows?.filter(row => row && typeof row === "object" && !Array.isArray(row));
    const fields = [...new Set(records?.flatMap(Object.keys))].sort();
    const coverage = Object.fromEntries(fields.map(key => [key, records.filter(row => row[key] != null).length]));
    console.log("MONID_SAMPLE", JSON.stringify({
      ...run, envelope: Object.keys(data ?? {}), rows: rows?.length ?? null, coverage,
      examples: records?.slice(0, 2).map(row => ({
        title: typeof row.title === "string" ? row.title.slice(0, 140) : undefined,
        id: typeof row.id === "string" ? row.id.slice(0, 80) : undefined,
      })),
    }));
    if (!rows) process.exitCode = 1;
  } catch (err) {
    console.error("MONID_SAMPLE", JSON.stringify({ platform, error: err.message }));
    process.exitCode = 1;
  }
}
