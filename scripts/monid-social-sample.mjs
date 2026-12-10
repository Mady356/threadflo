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
async function runSample(platform) {
  async function timedRequest(url, init) {
    const stage = init.body ? "search" : url.includes("/public/") ? "catalog" : "result";
    const started = Date.now();
    try {
      const response = await fetch(url, init);
      console.log("MONID_REQUEST", platform, stage, response.status, Date.now() - started);
      return response;
    } catch (error) {
      throw new Error(`${stage} failed after ${Date.now() - started}ms: ${error.name}`);
    }
  }
  try {
    const { data, ...run } = await sampleSocialSearch(platform, process.env.MONID_API_KEY, timedRequest);
    const rows = findRows(data);
    const records = rows?.filter(row => row && typeof row === "object" && !Array.isArray(row));
    const fields = [...new Set(records?.flatMap(Object.keys))].sort();
    const coverage = Object.fromEntries(fields.map(key => [key, records.filter(row => row[key] != null).length]));
    console.log("MONID_SAMPLE", JSON.stringify({
      ...run, envelope: Object.keys(data ?? {}), rows: rows?.length ?? null, coverage,
      examples: records?.slice(0, 2).map(row => ({
        title: typeof row.title === "string" ? row.title.slice(0, 140) : undefined,
        excerpt: !row.title && typeof row.text === "string" ? row.text.slice(0, 100) : undefined,
        views: typeof row.views === "number" ? row.views : undefined,
        id: typeof row.id === "string" ? row.id.slice(0, 80) : undefined,
      })),
    }));
    if (!rows) process.exitCode = 1;
  } catch (err) {
    console.error("MONID_SAMPLE", JSON.stringify({ platform, error: err.message }));
    process.exitCode = 1;
  }
}

const selected = process.argv.slice(2);
await Promise.all((selected.length ? selected : ["reddit", "youtube", "tiktok"]).map(runSample));
