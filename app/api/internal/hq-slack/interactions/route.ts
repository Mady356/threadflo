import { answerSlackInteraction } from "@/lib/living-map/hq-slack-notes";
import { slackNotesRoute } from "@/lib/living-map/hq-slack-notes-route";

// The hosted HQ database is in the US; keep HQ functions next to it (the merchant app stays in sin1).
export const preferredRegion = "iad1";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// Room for the work after the answer: reading the thread, one model call (20 s at most) and the reply in Slack.
export const maxDuration = 60;

/**
 * Slack's interactivity: the "Send to HQ" message shortcut and its form (docs/architecture/hq-slack.md, "Notes"). No founder session: Slack signs every request and the
 * middleware lets only this path through, by POST, on the HQ host. Only founders listed in THREADFLO_HQ_SLACK_FOUNDERS
 * can save a note. Nothing here approves, queues, cancels or runs anything.
 */
export const POST = slackNotesRoute(answerSlackInteraction);
