import { cloudFireUrl, cloudToken, githubToken } from "./hq-cloud-config";
import { filesBucketShape, filesKeyShape, filesUrlShape } from "./hq-files-storage";
import type { SettingView } from "./hq-logistics-view";

/**
 * Keys & settings on Logistics (docs/architecture/hq-logistics.md): the names of the settings this HQ reads, and whether
 * each one is present and in the shape HQ expects, worked out from this deployment's own environment. Never a value,
 * a length, a prefix or a hash of one. HQ asks nothing of Vercel and holds no Vercel token, so it cannot see other
 * environments (Production) or other deployments.
 */

type Env = Record<string, string | undefined>;
type Rule = {
  name: string; group: Group; purpose: string;
  /** required: HQ is broken without it. feature: needed once any setting of its group is set. optional: never needed. */
  need: "required" | "feature" | "optional";
  /** Well formed. Called only when the setting is present. */
  shape: (value: string, env: Env) => boolean;
};

export const settingGroups = ["Sign-in", "Database", "Mac queue", "Notifications", "Slack", "Slack notes and AI", "Cloud jobs", "Files", "Map designs", "ChatGPT"] as const;
type Group = (typeof settingGroups)[number];

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ids = (value: string) => {
  const parts = value.split(",").map(part => part.trim()).filter(Boolean);
  return parts.length > 0 && parts.every(part => uuid.test(part));
};
const origin = (value: string) => /^https:\/\/[a-z0-9]+(?:[.-][a-z0-9]+)+$/.test(value);
const any = () => true;
const flag = (value: string) => value === "1";

export const settingRules: Rule[] = [
  { name: "THREADFLO_HOSTED_HQ", group: "Sign-in", need: "required", purpose: "Marks this deployment as the hosted HQ", shape: flag },
  { name: "SATVASEEKR_APP_ENV", group: "Sign-in", need: "required", purpose: "Must be staging on the hosted HQ", shape: value => value === "staging" },
  { name: "THREADFLO_HQ_SUPABASE_REF", group: "Sign-in", need: "required", purpose: "The HQ's own Supabase project", shape: value => /^[a-z0-9]{20}$/.test(value) },
  { name: "NEXT_PUBLIC_SUPABASE_URL", group: "Sign-in", need: "required", purpose: "Founder sign-in; must match the HQ project",
    shape: (value, env) => value === `https://${env.THREADFLO_HQ_SUPABASE_REF?.trim() ?? ""}.supabase.co` },
  { name: "NEXT_PUBLIC_SUPABASE_ANON_KEY", group: "Sign-in", need: "required", purpose: "Founder sign-in (public key)", shape: value => /^[A-Za-z0-9._-]{20,}$/.test(value) },
  { name: "THREADFLO_ENGINEERING_ORIGIN", group: "Sign-in", need: "required", purpose: "The HQ's own address", shape: origin },
  { name: "THREADFLO_OPERATOR_USER_IDS", group: "Sign-in", need: "required", purpose: "Who may open HQ", shape: ids },
  { name: "THREADFLO_ENGINEERING_FOUNDER_IDS", group: "Sign-in", need: "required", purpose: "Which of them are founders", shape: ids },
  { name: "THREADFLO_HQ_ALLOW_SINGLE_FACTOR", group: "Sign-in", need: "optional", purpose: "Allows sign-in without two-factor", shape: flag },
  { name: "THREADFLO_HQ_INTEGRATION_PILOT", group: "Sign-in", need: "optional", purpose: "Only on the synthetic pilot", shape: flag },
  { name: "THREADFLO_HQ_DATABASE_URL", group: "Database", need: "required", purpose: "The shared ledger and every HQ table",
    shape: value => { try { return ["postgres:", "postgresql:"].includes(new URL(value).protocol); } catch { return false; } } },
  { name: "THREADFLO_HQ_DATABASE_CA", group: "Database", need: "optional", purpose: "Certificate for the database connection", shape: value => value.includes("BEGIN CERTIFICATE") },
  { name: "THREADFLO_HQ_SOURCE_SHA", group: "Database", need: "optional", purpose: "The commit a manual HQ build came from", shape: value => /^[0-9a-f]{40}$/.test(value) },
  { name: "THREADFLO_HQ_WORKER_TOKEN_SECRET", group: "Mac queue", need: "required", purpose: "Signs Mac tokens and enrolment codes", shape: value => value.length >= 32 },
  { name: "THREADFLO_HQ_PUSH_PUBLIC_KEY", group: "Notifications", need: "feature", purpose: "Browser notifications (public key)", shape: value => /^[A-Za-z0-9_-]{87}$/.test(value) },
  { name: "THREADFLO_HQ_PUSH_PRIVATE_KEY", group: "Notifications", need: "feature", purpose: "Browser notifications (private key)", shape: value => /^[A-Za-z0-9_-]{43}$/.test(value) },
  { name: "THREADFLO_HQ_PUSH_SUBJECT", group: "Notifications", need: "optional", purpose: "Contact for push services; the HQ address when empty",
    shape: value => /^(?:mailto:[^\s@]+@[^\s@]+\.[^\s@]+|https:\/\/\S+)$/.test(value) && value.length <= 200 },
  { name: "THREADFLO_HQ_SLACK_BOT_TOKEN", group: "Slack", need: "feature", purpose: "Posts to the founders' channel", shape: value => /^xoxb-[A-Za-z0-9-]{10,250}$/.test(value) },
  { name: "THREADFLO_HQ_SLACK_SIGNING_SECRET", group: "Slack", need: "feature", purpose: "Checks that a request came from Slack", shape: value => /^[0-9a-f]{32}$/.test(value) },
  { name: "THREADFLO_HQ_SLACK_CHANNEL_ID", group: "Slack", need: "feature", purpose: "The founders' channel", shape: value => /^C[A-Z0-9]{6,20}$/.test(value) },
  { name: "THREADFLO_HQ_SLACK_TEAM_ID", group: "Slack", need: "feature", purpose: "The founders' Slack workspace", shape: value => /^T[A-Z0-9]{6,20}$/.test(value) },
  { name: "THREADFLO_HQ_SLACK_FOUNDERS", group: "Slack notes and AI", need: "feature", purpose: "Who may send notes to HQ, and their names",
    shape: value => { const entries = value.split(",").map(entry => entry.trim()); return entries.length <= 10 && entries.every(entry => /^[UW][A-Z0-9]{2,20}:[A-Za-z][A-Za-z0-9_-]{0,29}$/.test(entry)); } },
  { name: "THREADFLO_HQ_SLACK_MODEL", group: "Slack notes and AI", need: "optional", purpose: "The model that reads notes; a small default when empty",
    shape: value => /^[a-z0-9-]{1,40}\/[a-z0-9._:-]{1,80}$/.test(value) },
  { name: "AI_GATEWAY_API_KEY", group: "Slack notes and AI", need: "optional", purpose: "AI Gateway key; Vercel's own sign-in is used when empty", shape: any },
  { name: "VERCEL_OIDC_TOKEN", group: "Slack notes and AI", need: "optional", purpose: "Vercel's own sign-in for AI Gateway, set by Vercel",
    shape: value => /^[A-Za-z0-9._-]{20,8192}$/.test(value) },
  { name: "THREADFLO_HQ_CLOUD_URL", group: "Cloud jobs", need: "feature", purpose: "Where HQ asks Claude to start a cloud session", shape: value => cloudFireUrl.test(value) },
  { name: "THREADFLO_HQ_CLOUD_TOKEN", group: "Cloud jobs", need: "feature", purpose: "The key for exactly that task in Claude", shape: value => cloudToken.test(value) },
  { name: "THREADFLO_MAP_GITHUB_TOKEN", group: "Cloud jobs", need: "feature", purpose: "Reads pull requests on GitHub, to check cloud jobs and show them on the map", shape: value => githubToken.test(value) },
  { name: "THREADFLO_HQ_FILES_URL", group: "Files", need: "feature", purpose: "The Supabase project that keeps HQ's files", shape: filesUrlShape },
  { name: "THREADFLO_HQ_FILES_KEY", group: "Files", need: "feature", purpose: "The server-side key for that file storage", shape: filesKeyShape },
  { name: "THREADFLO_HQ_FILES_BUCKET", group: "Files", need: "optional", purpose: "The private bucket's name; hq-files when empty", shape: filesBucketShape },
  { name: "NEXT_PUBLIC_THREADFLO_HQ_FIGMA_CLIENT_ID", group: "Map designs", need: "optional", purpose: "Lets an item’s page follow the screen you click to in its Figma prototype. Not a secret",
    shape: value => /^[A-Za-z0-9_-]{8,64}$/.test(value) },
  { name: "THREADFLO_HQ_CHATGPT_CLIENT_ID", group: "ChatGPT", need: "feature", purpose: "The ChatGPT connector's client", shape: any },
  { name: "THREADFLO_HQ_CHATGPT_OWNER_ID", group: "ChatGPT", need: "feature", purpose: "The founder who approves the connector", shape: value => uuid.test(value) },
  { name: "THREADFLO_HQ_CHATGPT_CALLBACK", group: "ChatGPT", need: "feature", purpose: "The connector's return address", shape: value => /^https:\/\/\S+$/.test(value) },
  { name: "THREADFLO_HQ_CHATGPT_READER", group: "ChatGPT", need: "optional", purpose: "Only on the read-only ChatGPT deployment", shape: flag },
  { name: "THREADFLO_HQ_CHATGPT_HOME", group: "ChatGPT", need: "optional", purpose: "Only on the read-only ChatGPT deployment", shape: origin },
];

/** Groups whose settings matter only once any of them is set. Slack notes need Slack itself. */
const featureOn = (group: Group, env: Env) => {
  const present = (name: string) => Boolean(env[name]?.trim());
  const members = (name: Group) => settingRules.filter(rule => rule.group === name && rule.need !== "optional").some(rule => present(rule.name));
  return group === "Slack notes and AI" ? members("Slack") || members(group) : members(group);
};

/**
 * Each setting's status from presence and shape only. `oidc` says whether Vercel passed its own token on this request
 * (Vercel sends it as a header, not always as a variable).
 */
export function settingsStatus(env: Env = process.env, { oidc = false }: { oidc?: boolean } = {}): SettingView[] {
  return settingRules.map(rule => {
    const value = env[rule.name]?.trim() ?? "";
    const present = Boolean(value) || (rule.name === "VERCEL_OIDC_TOKEN" && oidc);
    const malformed = Boolean(value) && !rule.shape(value, env);
    const needed = rule.need === "required" || (rule.need === "feature" && featureOn(rule.group, env));
    const status = present && !malformed ? "set" : needed || malformed ? "missing" : "optional";
    return { name: rule.name, group: rule.group, purpose: rule.purpose, status, malformed };
  });
}

export const settingHint = "Add it in Vercel → threadflo-hq → Environment Variables with Preview ticked (not Production).";
