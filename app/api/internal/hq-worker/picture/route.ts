import { jobPicture, pictureReader } from "@/lib/living-map/hq-picture";
import { slackConfig } from "@/lib/living-map/hq-slack";
import { workerRoute } from "@/lib/living-map/hq-worker-http";

// The hosted HQ database is in the US; keep HQ functions next to it (the merchant app stays in sin1).
export const preferredRegion = "iad1";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 20;

/** The founder's picture for the job this Mac is planning, read from Slack for this one answer and kept nowhere. */
export const POST = workerRoute((db, device, body) => {
  const config = slackConfig();
  return jobPicture(db, device, body, config && pictureReader(config));
}, 1024);
