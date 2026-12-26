/**
 * Browser bundle entry: exposes the pipeline as `window.ThreadfloCompetitor`
 * so it can run in any ordinary browser page that can read public Shopify
 * storefront endpoints. Build with `npm run build:competitor-browser`.
 */
import { dominantColour } from "./colour";
import { buildRegistry, listAnchors, monitor, runPipeline, type PipelineOptions } from "./pipeline";
import { politeEnv, type RobotsLog } from "./robots";
import type { SourceEnv } from "./shopify-source";
import { discoverStores } from "./store-discovery";
import { evaluateAnchor } from "./evaluate";
import { compareSnapshots, takeSnapshot } from "./watch";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Requests are checked against each host's robots.txt unless `robots: false` (tests with stubbed hosts). */
export function browserEnv(opts: { delayMs?: number; robots?: boolean } = {}): SourceEnv {
  if (opts.robots === false) return rawEnv(opts);
  const env = politeEnv(rawEnv(opts));
  robotsLogs.push(env.robots);
  return env;
}

/** Every robots.txt log from this page's runs, merged: what each host's rules were and what was skipped. */
const robotsLogs: RobotsLog[] = [];
function robotsSummary(): RobotsLog {
  const out: RobotsLog = { agent: robotsLogs[0]?.agent ?? "", hosts: {}, skipped: [] };
  for (const l of robotsLogs) {
    Object.assign(out.hosts, l.hosts);
    for (const s of l.skipped) if (!out.skipped.some((x) => x.url === s.url)) out.skipped.push(s);
  }
  return out;
}

function rawEnv(opts: { delayMs?: number } = {}): SourceEnv {
  const delay = opts.delayMs ?? 250;
  // Ask for exactly what is wanted. A Shopify product URL answers with JSON, not the page,
  // when the Accept header lists application/json first.
  const get = async (url: string, accept: string) => {
    await sleep(delay); // polite: one request at a time per call site, never a burst
    const r = await fetch(url, { credentials: "omit", headers: { accept } });
    if (!r.ok) throw new Error(`${r.status} ${url}`);
    return r;
  };
  return {
    fetchJSON: async (u) => (await get(u, "application/json")).json(),
    fetchText: async (u) => (await get(u, "text/html,text/plain;q=0.9,*/*;q=0.5")).text(),
    parseHTML: (html) => new DOMParser().parseFromString(html, "text/html"),
    sampleColour: (src) =>
      new Promise((resolve) => {
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.onload = () => {
          try {
            const c = document.createElement("canvas");
            c.width = 64;
            c.height = 64;
            const ctx = c.getContext("2d")!;
            ctx.drawImage(img, 0, 0, 64, 64);
            resolve(dominantColour(ctx.getImageData(0, 0, 64, 64).data, 64, 64));
          } catch {
            resolve(null);
          }
        };
        img.onerror = () => resolve(null);
        img.src = src.includes("?") ? `${src}&width=128` : `${src}?width=128`;
      }),
  };
}

const api = {
  browserEnv,
  politeEnv,
  robotsSummary,
  run: (o: Omit<PipelineOptions, "env"> & { env?: SourceEnv }) => runPipeline({ ...o, env: o.env ?? browserEnv() }),
  listAnchors: (host: string, o?: { pages?: number; perCategory?: number; exclude?: string[] }) => listAnchors(browserEnv(), host, o),
  buildRegistry: (stores: { host: string; label: string }[], checkedAt: string, pages?: number) => buildRegistry(browserEnv(), stores, checkedAt, pages),
  discoverStores: (registry: Parameters<typeof discoverStores>[1], o: Parameters<typeof discoverStores>[2]) => discoverStores(browserEnv(), registry, o),
  takeSnapshot: (host: string, o?: { pages?: number; track?: string[] }) => takeSnapshot(browserEnv(), host, o),
  compareSnapshots,
  evaluateAnchor: (registry: Parameters<typeof evaluateAnchor>[1], anchor: { host: string; handle: string }) => evaluateAnchor(browserEnv(), registry, anchor),
  monitor: (prev: Parameters<typeof monitor>[0]) => monitor(prev, browserEnv()),
};
(globalThis as unknown as { ThreadfloCompetitor: typeof api }).ThreadfloCompetitor = api;
