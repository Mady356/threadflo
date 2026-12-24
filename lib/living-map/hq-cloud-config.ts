/** What cloud jobs need (docs/architecture/hq-cloud.md). Founders set all three in Vercel; HQ never shows or logs a value. */
export type CloudConfig = { url: string; token: string; github: string };
export const cloudFireUrl = /^https:\/\/api\.anthropic\.com\/v1\/claude_code\/routines\/trig_[A-Za-z0-9]{8,64}\/fire$/;
export const cloudToken = /^sk-ant-[A-Za-z0-9_-]{20,300}$/;
export const githubToken = /^(?:github_pat_|ghp_)[A-Za-z0-9_]{20,300}$/;

/** Null unless every part is there and looks right: a job is never started that HQ could not check afterwards. */
export function cloudConfig(env: Record<string, string | undefined> = process.env): CloudConfig | null {
  const url = env.THREADFLO_HQ_CLOUD_URL?.trim() ?? "", token = env.THREADFLO_HQ_CLOUD_TOKEN?.trim() ?? "", github = env.THREADFLO_MAP_GITHUB_TOKEN?.trim() ?? "";
  return cloudFireUrl.test(url) && cloudToken.test(token) && githubToken.test(github) ? { url, token, github } : null;
}
