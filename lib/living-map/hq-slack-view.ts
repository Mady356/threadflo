/**
 * Pure helpers for "From Slack" in HQ (docs/architecture/hq-slack.md). Safe for the browser: no Node module, no secret.
 * The founder API returns these shapes. Slack messages are shown to founders and nothing else: no Slack text decides,
 * approves, queues or runs anything, and none of it is put into a plan, a prompt or a packet.
 */

export type SlackState = "ready" | "unset" | "unstored";
export type SlackMessageView = {
  ts: string; threadTs: string | null; user: string; author: string | null;
  /** Null when HQ withheld the text because it looked private. */
  text: string | null; withheld: boolean; files: boolean; edited: boolean;
  at: string; permalink: string;
  component: string | null; goal: string | null;
  filedBy: "auto" | "founder" | null; reason: string | null;
};
export type SlackView = { state: SlackState; missing: string[]; channelUrl: string | null; messages: SlackMessageView[] };

/** What the Slack card says before it can show anything. Never a value, only which setting is missing. */
export function slackStateText(view: Pick<SlackView, "state" | "missing">) {
  if (view.state === "ready") return "Messages from the founders’ Slack channel appear here, next to what they mention.";
  if (view.state === "unstored") return "Slack is connected, but the HQ database is missing its Slack table (migration 005). Nothing is posted or kept until it is applied.";
  return view.missing.length
    ? "Slack isn’t set up on this HQ yet. Missing: " + view.missing.join(", ") + ". See docs/architecture/hq-slack.md."
    : "Slack isn’t set up on this HQ yet. See docs/architecture/hq-slack.md.";
}

export const slackBoundary = "Display only. HQ does nothing with these messages. Work starts in Slack only when a founder writes @Threadflo HQ or /hq job, and a plan is approved there only with its button.";

const entities: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">" };

/**
 * Slack's stored text as plain words: `<https://x|label>` becomes "label (https://x)", `<@U1>` becomes "@U1", a channel
 * link its name, and the three escaped characters come back. Nothing becomes a link: the page shows it as text.
 */
export function slackPlain(text: string) {
  return text.replace(/<([^<>]{1,2000})>/g, (_whole, inner: string) => {
    const [target, label] = inner.split("|", 2);
    if (target.startsWith("@")) return "@" + (label || target.slice(1));
    if (target.startsWith("#")) return "#" + (label || target.slice(1));
    if (target.startsWith("!")) return "@" + (label || target.slice(1).split("^")[0]);
    return label && label !== target ? label + " (" + target + ")" : target;
  }).replace(/&(?:amp|lt|gt);/g, match => entities[match]);
}

/** Why a message sits where it does, in a few words. */
export function slackFiledText(message: Pick<SlackMessageView, "filedBy" | "reason">) {
  if (message.filedBy === "founder") return "Attached by a founder";
  return message.reason ? "Filed here because it " + message.reason : "";
}

export const isUnfiled = (message: Pick<SlackMessageView, "component" | "goal">) => !message.component && !message.goal;

/** A shape check on what the founder API returned. Anything unexpected is treated as "not set up". */
export function readSlackView(value: unknown): SlackView {
  const input = value && typeof value === "object" ? value as Partial<SlackView> : {};
  const state = input.state === "ready" || input.state === "unstored" ? input.state : "unset";
  return { state, missing: Array.isArray(input.missing) ? input.missing.filter(item => typeof item === "string") : [],
    channelUrl: typeof input.channelUrl === "string" && input.channelUrl.startsWith("https://slack.com/") ? input.channelUrl : null,
    messages: Array.isArray(input.messages) ? input.messages.filter(item => item && typeof item.ts === "string") : [] };
}
