import { existsSync } from "node:fs";
import { join } from "node:path";
import { keyFromEnv } from "@/lib/integrations/accounting/crypto";
import { usableModel, visionModel } from "@/lib/server/ai-model";

/** The video program that comes with the optional package ffmpeg-static. Missing where that package could not be installed. */
const packaged = () => { const at = join(process.cwd(), "node_modules", "ffmpeg-static", "ffmpeg"); return existsSync(at) ? at : ""; };
const named = (business: string, setting: string | undefined) =>
  (setting || "").toLowerCase().split(",").map((id) => id.trim()).filter(Boolean).includes(business.trim().toLowerCase());
/**
 * Which businesses can connect an Instagram account (docs/integrations/instagram.md). Read on the server only:
 *   unset or blank   off for everyone (the default)
 *   business ids     on for those businesses, separated by commas
 * There is no "all": until Meta has reviewed Threadflo's app, it works only for accounts whose owner has a role on that app,
 * and buyers' messages are other people's words, which each shop has to be told about first.
 */
export const instagramOn = (business: string, setting = process.env.THREADFLO_INSTAGRAM) => named(business, setting);
/**
 * Making posts and reels without connecting anything: the shop shares them from the phone (THREADFLO_INSTAGRAM_MAKE).
 *   unset or blank   off for everyone (the default)
 *   business ids     on for those businesses, separated by commas
 *   all              on for every business
 * "all" is possible here, unlike above: nothing is read from Instagram, no buyer is involved and Meta has nothing to approve.
 * A business that can connect can always do this too.
 */
export const instagramMakeOn = (business: string, make = process.env.THREADFLO_INSTAGRAM_MAKE, on = process.env.THREADFLO_INSTAGRAM) =>
  Boolean(business.trim()) && ((make || "").trim().toLowerCase() === "all" || named(business, make) || named(business, on));
/** The AI that writes words: the provider and key the app already reads bills with. Without a key, people write their own. */
export const wordsAi = (env: NodeJS.ProcessEnv = process.env) => {
  const key = env.OPENAI_API_KEY?.trim() ?? "";
  return key ? { key, model: usableModel(env.THREADFLO_INSTAGRAM_MODEL) || visionModel() } : null;
};
/**
 * Answering a buyer from inside Threadflo. A second switch, off by default: until a founder decides otherwise, a person
 * reads here and answers in Instagram.
 */
export const instagramReplyOn = (business: string, reply = process.env.THREADFLO_INSTAGRAM_REPLY, on = process.env.THREADFLO_INSTAGRAM) =>
  named(business, on) && named(business, reply);

/** Threadflo's own Meta app. Until every value is set, the connection shows as not available yet. */
export function instagramConfig(env: NodeJS.ProcessEnv = process.env) {
  const pick = (...names: string[]) => names.map((n) => env[n]?.trim()).find(Boolean) ?? "";
  // The same Meta app as Meta Ads unless Instagram is given one of its own.
  const appId = pick("INSTAGRAM_APP_ID", "META_APP_ID"), appSecret = pick("INSTAGRAM_APP_SECRET", "META_APP_SECRET");
  const configId = pick("INSTAGRAM_LOGIN_CONFIG_ID"), redirectUri = pick("INSTAGRAM_REDIRECT_URI"), verifyToken = pick("INSTAGRAM_WEBHOOK_VERIFY_TOKEN");
  const key = keyFromEnv(env.INSTAGRAM_TOKEN_ENCRYPTION_KEY);
  return {
    appId, appSecret, configId, redirectUri, verifyToken, key,
    /** The program that makes video. Without it a reel can only be a video the person chose. */
    ffmpeg: pick("THREADFLO_FFMPEG") || packaged(),
    configured: Boolean(appId && appSecret && configId && redirectUri && verifyToken && key),
  };
}
export type InstagramConfig = ReturnType<typeof instagramConfig>;
