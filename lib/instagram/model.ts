/**
 * What the Instagram screens and the server share: the words for a message, how long a shop may still answer, and what a
 * post may hold. No database and no screen in here. Limits are Meta's own, read on 26 December 2026
 * (docs/integrations/instagram.md lists the pages).
 */
import type { Style, StyleChange } from "./style";
export type Kind = "text" | "photo" | "video" | "voice" | "file" | "share" | "story_reply" | "story_mention" | "reel" | "once" | "other" | "deleted";
/** What a message was about, when Instagram says: the shop's own story, a post someone shared, or the advert that began the chat. */
export type About = { story?: { id: string | null; url: string | null }; share?: string; ad?: string; product?: string };

const SAID: Record<Exclude<Kind, "text">, string> = {
  photo: "Sent a photo", video: "Sent a video", voice: "Sent a voice message", file: "Sent a file", share: "Shared a post",
  story_reply: "Replied to your story", story_mention: "Mentioned you in their story", reel: "Shared a reel",
  once: "Sent a photo that can be seen once", other: "Sent something Instagram does not pass on", deleted: "Took a message back",
};
/** One line for a message. Words win; a photo or a voice note is named, never shown. */
export const said = (kind: Kind, text: string | null | undefined) => (kind === "deleted" ? SAID.deleted : (text || "").trim() || (kind === "text" ? "" : SAID[kind]));
export const aboutLine = (about: About | null | undefined) => (about?.story ? "About your story" : about?.share ? "About a post" : about?.ad ? "Came from your advert" : about?.product ? "About a product in your Instagram shop" : "");

/** Meta lets a business answer for 24 hours after the buyer's last message. After that only the Instagram app can. */
export const WINDOW = 24 * 3_600_000;
export const WEEK = 7 * 24 * 3_600_000;
/** Buyers' words are kept this long and then deleted. */
export const KEEP = 30 * 24 * 3_600_000;
export const leftToAnswer = (askedAt: string | number, now: number) => (typeof askedAt === "number" ? askedAt : Date.parse(askedAt)) + WINDOW - now;
/** "5 hours left", "40 minutes left", or that the time has passed. */
export function leftWords(left: number): string {
  if (left <= 0) return "24 hours have passed";
  const minutes = Math.max(1, Math.floor(left / 60_000));
  return minutes >= 60 ? `${Math.floor(minutes / 60)} hour${minutes >= 120 ? "s" : ""} left` : `${minutes} minute${minutes === 1 ? "" : "s"} left`;
}

export type PostKind = "post" | "story" | "reel" | "slideshow";
export const KIND_NAME: Record<PostKind, string> = { post: "Post", story: "Story", reel: "Reel", slideshow: "Reel" };
export const CAPTION_MOST = 2200, TAGS_MOST = 30, MENTIONS_MOST = 20, PHOTOS_MOST = 10, REPLY_MOST = 1000;
/** 100 MB: under Meta's own limits, and what the storage bucket accepts. */
export const VIDEO_MOST = 100 * 1024 * 1024;
export const VIDEO_TYPES = ["video/mp4", "video/quicktime"];
/** What can be made of what was chosen. One video, or one to ten photos. A story takes one photo; a reel from photos needs two. */
export function kindsFor(photos: number, video: boolean, canMakeVideo: boolean): PostKind[] {
  if (video) return photos ? [] : ["reel", "story"];
  if (photos < 1 || photos > PHOTOS_MOST) return [];
  return ["post", ...(photos === 1 ? (["story"] as const) : []), ...(photos >= 2 && canMakeVideo ? (["slideshow"] as const) : [])];
}
/** Said back to the person who wrote it. Empty when the words are fine. A story carries no words. */
export function captionProblem(caption: string): string {
  const text = caption.normalize("NFC");
  if (text.length > CAPTION_MOST) return `Keep it under ${CAPTION_MOST.toLocaleString("en-IN")} letters. This has ${text.length.toLocaleString("en-IN")}.`;
  if ((text.match(/#[\p{L}\p{N}_]+/gu) ?? []).length > TAGS_MOST) return `Instagram allows ${TAGS_MOST} hashtags in a post.`;
  if ((text.match(/@[A-Za-z0-9._]+/g) ?? []).length > MENTIONS_MOST) return `Instagram allows ${MENTIONS_MOST} mentions in a post.`;
  return "";
}

/** Where a post is. "unsure" is its own state: Instagram did not say whether it went up, so nobody may repeat it blindly. */
export type Step = "draft" | "posting" | "held" | "posted" | "failed" | "unsure";
export type Post = { id: string; kind: PostKind | null; caption: string; photos: number; video: boolean; step: Step; note: string; link: string | null; at: string };
export type Waiting = { id: string; name: string; last: string; kind: Kind; about: string; at: string; left: number };
export type Line = { id: string; own: boolean; kind: Kind; text: string; about: string; at: string };
/** What the shop may do here. Making works with nothing connected; connecting waits for Meta's yes and the shop's name in a switch. */
export type May = { make: boolean; write: boolean; connect: boolean };
export type InstagramView = {
  may: May;
  style: Style;
  /** unavailable: connecting is not open here. expired: Meta ended the sign-in. */
  state: "unavailable" | "not_connected" | "choose" | "connected" | "expired";
  account: { username: string; since: string } | null;
  choices: { id: string; username: string }[];
  paused: boolean;
  /** Meta has confirmed it will send this account's messages. */
  listening: boolean;
  trouble: string;
  canPost: boolean; canReply: boolean; canMakeVideo: boolean;
  waiting: Waiting[];
  posts: Post[];
  historyAt: string | null;
};
export type Thread = { id: string; name: string; left: number; lines: Line[] };
export type InstagramChange =
  | { do: "choose"; account: string }
  | { do: "pause" | "resume" | "disconnect" | "history" }
  | { do: "video"; id?: string; type: string; size: number }
  | { do: "ready"; id: string }
  | { do: "post"; id: string; kind: PostKind; caption: string }
  /** Put it together for the person to share from the phone. */
  | { do: "make"; id: string; kind: PostKind }
  | { do: "check" | "cancel"; id: string }
  | { do: "done"; buyer: string }
  | { do: "reply"; buyer: string; text: string }
  | StyleChange;
/** What Connections shows for Instagram. */
export type InstagramRow = { username: string; value: string };
/** A post made to be shared from the phone. The links work for an hour. */
export type Made = { step: "making" | "ready" | "stopped"; note: string; files: { url: string; type: "image/jpeg" | "video/mp4" }[] };
export const POSTING: ReadonlySet<Step> = new Set<Step>(["posting"]);
export const STEP_WORDS: Record<Step, string> = { draft: "Not posted yet", posting: "Posting…", held: "Ready, not posted", posted: "Posted", failed: "Not posted", unsure: "Check Instagram" };
