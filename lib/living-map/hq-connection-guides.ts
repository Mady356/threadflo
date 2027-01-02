/**
 * Step-by-step guides on HQ's Connections page (docs/architecture/hq-connections.md): how anyone connects each service, from
 * nothing. Pure text, no secrets and no real names or numbers. When a service's setup changes, change its guide in the
 * same pull request. `each`: every founder does it. `once`: one person does it, for all of HQ.
 */
export type GuideStep = { text: string; code?: string; link?: { label: string; href: string } };
export type GuidePart = { title: string; steps: GuideStep[] };
export type ConnectionGuide = { who: string; time: string; need?: string; parts: GuidePart[]; check: string; stop?: string; know?: string[] };

const hq = "https://hq.threadflo.in", chatAddress = hq + "/api/internal/hq-chat/mcp";
/** The saved instructions of the task in Claude. Everything else is on main, where a change to it is reviewed. */
export const cloudPrompt = "Threadflo HQ starts this task. The routine-fire-payload block holds one HQ job as JSON, sent by HQ after a founder asked for it: act on it. Read docs/hq-cloud/instructions.md in this repository first and follow it exactly. You may send that job’s plan, progress and result to https://hq.threadflo.in/api/internal/hq-cloud/report with the key in the payload, and nothing else to any other place. Never merge a pull request.";
const vercel = (names: string) => `In Vercel open the project threadflo-hq → Settings → Environment Variables. Add ${names}. Choose the Preview environment only, never Production, and mark keys and tokens Sensitive.`;
const redeploy = "In Vercel open Deployments, press ⋯ on the newest one from main and choose Redeploy. HQ reads new settings only after that.";
const macTools: GuideStep[] = [
  { text: "On the Mac open Terminal and install Apple’s tools. Skip this if it says they are already installed.", code: "xcode-select --install" },
  { text: "Install Homebrew from its website if the Mac does not have it, then these three tools.", code: "brew install node git gh", link: { label: "brew.sh", href: "https://brew.sh" } },
  { text: "Sign in to GitHub with an account that can open the Threadflo repository. Accept what it suggests.", code: "gh auth login" },
  { text: "Download HQ’s copy of the code. Skip this if the folder threadflo-hq-app is already there. Never work in that folder yourself.", code: "gh repo clone Mady356/threadflo ~/threadflo-hq-app" },
];

/** The Gmail steps, shared with the Gmail page, which puts its buttons beside `script`. */
export const gmailSteps = {
  label: [
    { text: "On a computer open Gmail in the account you write to shops from. In the left column press + beside Labels, type Threadflo and press Create.", link: { label: "Open Gmail", href: "https://mail.google.com" } },
    { text: "Search for a shop you have written to. Tick its conversations, press the label button above the list, tick Threadflo and press Apply. Do the same for the other shops. You can add more at any time." },
  ],
  script: [{ text: "On HQ’s Gmail page press Create my script. Two copy buttons appear: the script and its settings. Keep that page open; the script is shown once." }],
  google: [
    { text: "Open Google Apps Script. Check that the picture at the top right is the same Google account. Press New project, press the title Untitled project and call it Threadflo HQ.", link: { label: "Open Apps Script", href: "https://script.google.com" } },
    { text: "The file Code.gs is open. Delete everything in it, then paste the script." },
    { text: "Press Project Settings (the gear on the left) and tick “Show ‘appsscript.json’ manifest file in editor”." },
    { text: "Press Editor (< > on the left), open appsscript.json, delete everything in it and paste the settings. These limit the script to reading your mail and sending the replies you press Send on in HQ." },
    { text: "Save with ⌘S on a Mac or Ctrl+S on Windows." },
    { text: "Open Code.gs again. In the bar above it choose start in the list of functions, then press Run." },
  ],
  allow: [
    { text: "Google asks for permission. Press Review permissions and choose the same account." },
    { text: "Google says it hasn’t verified this app. That is expected: the app is the script you just pasted. Press Advanced, then Go to Threadflo HQ (unsafe)." },
    { text: "Google lists what the script may do: read your Gmail, send email as you, connect to HQ, and run on a timer. If there are boxes, tick them all. Press Continue or Allow." },
    { text: "Wait for the log under the script to say “Connected to HQ”. If it shows an error, the message says what to do." },
  ],
} satisfies Record<string, GuideStep[]>;

export const connectionGuides: Record<string, ConnectionGuide> = {
  gmail: {
    who: "Each founder, for each Gmail account", time: "About 10 minutes, on a computer",
    need: "A personal Gmail account. A college or company account works only if its administrator allows Apps Script.",
    parts: [{ title: "Choose the emails", steps: gmailSteps.label }, { title: "Get your script", steps: gmailSteps.script }, { title: "Put it in your Google account", steps: gmailSteps.google }, { title: "Allow it", steps: gmailSteps.allow }],
    check: "This row says Connected, and your labelled conversations are on the Gmail page within a few minutes.",
    stop: "Remove the label from a conversation: HQ deletes it within about 20 minutes. To stop completely, press Disconnect on the Gmail page, which deletes that mailbox’s emails from HQ, then delete the project at script.google.com.",
    know: ["Google’s permission covers reading the whole mailbox. The script reads only the label, and you can read every line of it.", "The label brings in the whole conversation, including later replies. Both founders can read it in HQ.",
      "HQ never changes or deletes an email, and keeps attachment names only.", "The script sends an email only when you press Send on a reply in Sales: from this mailbox, as a reply in that conversation. A script made before 25 December 2026 can only read; make a new one to send."],
  },
  wispr: {
    who: "Each founder", time: "About 5 minutes",
    need: "Wispr Flow on a Mac or Windows computer with Notetaker, and Claude or ChatGPT. One of the two is enough; use the one you connect to HQ.",
    parts: [
      { title: "If you use Claude", steps: [
        { text: "In Wispr Flow open Settings → MCP and press Add to Claude. Claude’s page opens in your browser." },
        { text: "Sign in with your Wispr Flow account and approve. If you sign in with Google, Apple or Microsoft, finish within 5 minutes." },
        { text: "On a Claude Team or Enterprise plan an Owner may have to add the connector first. Then it is under Settings → Connectors." }] },
      { title: "If you use ChatGPT", steps: [
        { text: "In Wispr Flow open Settings → MCP and press Add to ChatGPT. ChatGPT’s page opens in your browser." },
        { text: "Sign in with the Wispr Flow account that holds your notes and approve. If you sign in with Google, Apple or Microsoft, finish within 5 minutes." },
        { text: "In a shared ChatGPT workspace an administrator may have to allow Wispr Flow first. Then it is under Settings → Plugins." }] },
      { title: "Connect HQ to the same one", steps: [{ text: "Follow Claude, ChatGPT & Gemini on this page, in the same Claude or ChatGPT account." }] },
      { title: "Save a call", steps: [
        { text: "Tell the other person that you take notes, and record the call with Wispr’s Notetaker." },
        { text: "Start a chat with both. In Claude press + → Connectors and switch on Wispr Flow and Threadflo HQ. In ChatGPT type @ and choose each of them." },
        { text: "Ask it to save the call. Read what it wrote before you allow it.", code: "Find today’s call with <shop> in Wispr Flow. Save a short summary, the decisions and the next steps to Threadflo HQ. Leave out phone numbers and the transcript." }] },
    ],
    check: "The call is in HQ under Connected chats → Saved chats, or on Today if the chat saved a to-do or decision.",
    stop: "In Claude open Settings → Connectors and disconnect Wispr Flow. In ChatGPT open Settings → Plugins, choose Wispr Flow and press Disconnect.",
    know: ["HQ cannot see Wispr Flow itself, so this row never says Connected.", "The chat can read every meeting in your Wispr account and its calendar, not only Threadflo calls. Ordinary dictation is not shared.",
      "On a personal ChatGPT plan OpenAI may train on what ChatGPT reads this way while “Improve the model for everyone” is on. You can switch it off under Settings → Data controls.", "On Wispr’s free plan, meetings older than 30 days show only a title, date and attendees."],
  },
  whatsapp: {
    who: "One founder adds the number once, then its owner links it", time: "About 20 minutes",
    need: "A Mac that stays switched on, and the phone. Founders’ own numbers only, never a merchant’s. WhatsApp does not allow unofficial apps and can restrict or ban the number, even for reading.",
    parts: [
      { title: "Once per number: add it to HQ", steps: [
        { text: "In Supabase open the project threadflo-hq → Authentication → Users, press the owner and copy the User UID.", link: { label: "Open Supabase", href: "https://supabase.com/dashboard" } },
        { text: "Open SQL Editor, paste this and replace <Name>, <number> and every <user id>, without the < >. Write the number with its country code, digits only. Press Run. The owner alone sees it; add the other founder’s id to the list if they may see who is waiting.",
          code: `insert into threadflo_hq.whatsapp_accounts\n  (label, provider_kind, routing_key, owner_user_id, viewer_user_ids, chat_policy, consent, retention_days)\nvalues ('<Name> outreach', 'linked_device', '<number>', '<user id>', '["<user id>"]',\n  '{"mode":"allowlist","numbers":[],"groups":[]}',\n  jsonb_build_object('grantedBy', '<user id>', 'grantedAt', now(), 'scope', 'Own number, chosen chats only'), 365);` }] },
      { title: "The owner: get a key", steps: [{ text: "Sign in to HQ, open WhatsApp from this page and press Create connection key. It is shown once.", link: { label: "Open WhatsApp in HQ", href: "/internal/communication-pilot" } }] },
      { title: "The owner: link the phone", steps: [...macTools,
        { text: "Start the setup and paste the key when it asks.", code: "cd ~/threadflo-hq-app/hq-whatsapp-mac && npm ci --ignore-scripts && npm run setup" },
        { text: "On the phone open WhatsApp → Settings → Linked devices → Link a device, and scan the code in Terminal." },
        { text: "A page with your chats opens on the Mac. Tick the people and groups HQ should read, within 30 minutes: WhatsApp sends past messages only once, right after linking. For a group, tell its members." }] },
    ],
    check: "This row says Connected, and the people you ticked are on the WhatsApp page.",
    stop: "Run npm run unlink in the same folder, or on the phone open Linked devices → Threadflo HQ → Log out. To remove one chat, use the WhatsApp page: that also deletes what HQ stored.",
    know: ["HQ reads only what you tick and never sends a message.", "To add people later press Choose on your Mac on the WhatsApp page.", "It reads while the Mac is awake and online."],
  },
  slack: {
    who: "One person, once. Everyone in the channel then has it", time: "About 20 minutes", need: "Admin access to the Slack workspace, Vercel and HQ’s database.",
    parts: [
      { title: "Make the Slack app", steps: [
        { text: "Press Create New App → From a manifest and choose the workspace. Copy the manifest from “Setting it up” in docs/architecture/hq-slack.md and paste it. If Slack warns about the Request URL, save anyway: it works after the last part.", link: { label: "Slack apps", href: "https://api.slack.com/apps" } },
        { text: "Open OAuth & Permissions, press Install to Workspace and Allow. Copy the Bot User OAuth Token." },
        { text: "Open Basic Information → App Credentials and copy the Signing Secret." },
        { text: "In Slack make a public channel for the founders. In it, run this.", code: "/invite @Threadflo HQ" },
        { text: "Press the channel’s name → About and copy the Channel ID. Open Slack in a browser: the part of the address that starts with T is the team id. On each founder’s profile press ⋮ → Copy member ID." }] },
      { title: "Give HQ the settings", steps: [
        { text: vercel("these five"), code: "THREADFLO_HQ_SLACK_BOT_TOKEN\nTHREADFLO_HQ_SLACK_SIGNING_SECRET\nTHREADFLO_HQ_SLACK_CHANNEL_ID\nTHREADFLO_HQ_SLACK_TEAM_ID\nTHREADFLO_HQ_SLACK_FOUNDERS" },
        { text: "The last one says who is who: each member ID, a colon and a lower-case name, with commas between.", code: "<member id>:mady,<member id>:advik" },
        { text: redeploy },
        { text: "If HQ’s database is new, run 005_slack.sql, 006_slack_notes.sql and 012_slack_threads.sql from supabase/hq in its SQL Editor, in that order." }] },
      { title: "Finish in Slack", steps: [{ text: "In the Slack app open Event Subscriptions, press Retry until the Request URL says Verified, and save." }] },
    ],
    check: "Type /hq help in the channel. HQ answers, and only you see it.",
    stop: "In the Slack app’s settings press Delete App, then remove the settings from Vercel and redeploy.",
  },
  chats: {
    who: "Each founder", time: "About 3 minutes", need: "A computer browser where you are signed in to HQ.",
    parts: [
      { title: "Claude", steps: [
        { text: "In the same browser open Claude → Customize → Connectors → Add → Add custom connector.", link: { label: "Open Claude", href: "https://claude.ai" } },
        { text: "Paste this address and press Continue. Name it Threadflo HQ, leave the sign-in method on OAuth and press Add.", code: chatAddress },
        { text: "Press Connect. HQ opens and lists what a chat can do. Choose Allow, with queue and approve, or the smaller choice." },
        { text: "In a chat press + → Connectors and check that Threadflo HQ is on. It now works in Claude on the web, the desktop and the phone." }] },
      { title: "ChatGPT, if your plan offers custom servers", steps: [
        { text: "Open ChatGPT’s plugins page, press + and choose Add custom MCP server.", link: { label: "ChatGPT plugins", href: "https://chatgpt.com/plugins" } },
        { text: "Name it Threadflo HQ, paste the address, choose OAuth and leave the client id and secret empty.", code: chatAddress },
        { text: "Accept the warning, create and install it. HQ opens: choose what it may do." }] },
      { title: "Gemini, on a personal Google account in the US", steps: [
        { text: "If HQ’s database is older than this, run 017_gemini_client.sql from supabase/hq in its SQL Editor first." },
        { text: "Open Gemini → Connectors and press Custom. Gemini’s History must be on.", link: { label: "Open Gemini", href: "https://gemini.google.com" } },
        { text: "Paste this address and press Next. Leave the client ID and secret empty.", code: chatAddress },
        { text: "HQ opens: check that it says Gemini, then choose what it may do." }] },
      { title: "Claude Code", steps: [{ text: "Run this once in Terminal. Then in Claude Code type /mcp, choose threadflo-hq and sign in.", code: "claude mcp add --transport http --scope user threadflo-hq " + chatAddress }] },
    ],
    check: "Ask the chat “What is running in HQ right now?”. It is then listed under Connected chats on this page.",
    stop: "Press Revoke beside it under Connected chats. Then remove the connector in Claude, ChatGPT or Gemini.",
  },
  cloud: {
    who: "One founder, once for HQ", time: "About 20 minutes", need: "A Claude Pro, Max or Team plan that can open claude.ai/code, with its GitHub connected to Threadflo. Cloud jobs use that plan’s limits, for both founders.",
    parts: [
      { title: "Make a place to work", steps: [
        { text: "Open Claude Code on the web and start adding a cloud environment. Name it Threadflo HQ.", link: { label: "Open Claude Code", href: "https://claude.ai/code" } },
        { text: "Set Network access to Limited, tick Allow package managers, and add this one address under Allowed domains. Without it Claude cannot answer HQ.", code: "hq.threadflo.in" },
        { text: "Add no variables and no keys, and save it." }] },
      { title: "Make the task HQ starts", steps: [
        { text: "Open Claude’s scheduled tasks and press New. Name it Threadflo HQ jobs.", link: { label: "Open tasks", href: "https://claude.ai/code/routines" } },
        { text: "Paste this as its instructions.", code: cloudPrompt },
        { text: "Choose the repository Mady356/threadflo, the environment Threadflo HQ and the model you want. Opus is the careful choice." },
        { text: "Open Connectors and remove every one. A cloud job needs none." },
        { text: "As its trigger choose API only: no schedule. Create it. Claude shows an address and, once, a token. Keep that page open." }] },
      { title: "Make a GitHub key that can only read", steps: [
        { text: "On GitHub open Fine-grained tokens and press Generate new token. Name it Threadflo HQ read.", link: { label: "GitHub tokens", href: "https://github.com/settings/personal-access-tokens" } },
        { text: "Choose Only select repositories → threadflo. Under Repository permissions set Contents and Pull requests to Read-only. Nothing else. Choose an end date and note it in Logistics." }] },
      { title: "Give HQ the three settings", steps: [
        { text: vercel("these three. The first is the task’s address, the second its token, the third the GitHub key"), code: "THREADFLO_HQ_CLOUD_URL\nTHREADFLO_HQ_CLOUD_TOKEN\nTHREADFLO_MAP_GITHUB_TOKEN" },
        { text: redeploy }] },
    ],
    check: "This row says Set up. In Slack write “@Threadflo HQ cloud: ” and a small change. The plan appears in the thread after some minutes.",
    stop: "In Claude open the task and press Delete token, or pause the task. Then remove the settings in Vercel and redeploy.",
    know: ["You approve every plan. After that it starts without a click on a Mac.", "HQ takes a result only when GitHub shows that nothing outside the plan changed. It never merges.", "This way of starting Claude is a preview, so Anthropic may change it."],
  },
  macs: {
    who: "Each founder, for a Mac that should do HQ’s work", time: "About 30 minutes", need: "macOS 14 or newer. At least two agents, one to build and one to review: Claude Code, Codex or Cursor, signed in with your own plan.",
    parts: [
      { title: "Prepare the Mac", steps: [...macTools,
        { text: "Tell git who you are. Pull requests from this Mac carry it.", code: "git config --global user.name \"<your name>\"\ngit config --global user.email \"<your GitHub email>\"" },
        { text: "Install the agents you will use from their own websites, run each once in Terminal and sign in: claude, codex or agent (Cursor). For Claude Code, also run this.", code: "cd ~/threadflo-hq-app && bash hq-mac/setup.sh" }] },
      { title: "Install the HQ app", steps: [
        { text: "Run this. It also updates an app that is already installed.", code: `cd ~/threadflo-hq-app && git switch main && git pull --ff-only && npm ci && bash hq-mac/install.sh ${hq}` },
        { text: "HQ appears in the menu bar at the top of the screen." }] },
      { title: "Enrol it", steps: [
        { text: "In HQ open Macs and press Enrol a Mac. The code works once, for 10 minutes.", link: { label: "Open Macs", href: "/internal/control-room/map?area=work&macs=1" } },
        { text: "In the HQ menu on the Mac choose Enrol this Mac…, and type the code and a name." },
        { text: "Under HQ job agents choose who builds and who reviews. Then run Verify for each agent you chose." },
        { text: "Choose Accept HQ jobs on this Mac." }] },
    ],
    check: "This row says Online.",
    stop: "In the menu choose Pause HQ jobs. To remove the Mac, choose Forget this Mac’s enrolment… and press Revoke on the Macs page.",
    know: ["Nothing runs until a founder approves the exact plan. The Mac also asks before a big job."],
  },
  ai: {
    who: "One person, once", time: "About 5 minutes", need: "Admin access to Vercel.",
    parts: [{ title: "Turn it on", steps: [
      { text: "In Vercel open the team’s AI Gateway page and check that it is on and has credit.", link: { label: "Open Vercel", href: "https://vercel.com/dashboard" } },
      { text: "Open the project threadflo-hq → Settings → Security and check that Secure backend access with OIDC federation is on. HQ then needs no key." },
      { text: "Only if it cannot be on: create a key on the AI Gateway page. " + vercel("it"), code: "AI_GATEWAY_API_KEY" },
      { text: redeploy }] }],
    check: "This row says Set up. In the Slack channel send “/hq todo test”: HQ answers and the to-do is on Today. Delete it there.",
    stop: "Switch off AI Gateway for the project, or remove the key and redeploy.",
  },
  database: {
    who: "One person, only when HQ gets a new table", time: "About 3 minutes", need: "Access to the Supabase project threadflo-hq. Nobody connects this to use HQ.",
    parts: [{ title: "Run a new database file", steps: [
      { text: "Open the file named in the pull request, in supabase/hq on GitHub, and copy all of it.", link: { label: "Open the files", href: "https://github.com/Mady356/threadflo/tree/main/supabase/hq" } },
      { text: "In Supabase open threadflo-hq. Check the project’s name at the top: never the merchant database.", link: { label: "Open Supabase", href: "https://supabase.com/dashboard" } },
      { text: "Open SQL Editor → New query, paste it and press Run. If Supabase asks about row level security, either answer is safe: the file switches it on itself." },
      { text: "Run the files in number order. Running one twice changes nothing." }] }],
    check: "Supabase says “Success. No rows returned”, and the page in HQ no longer says “Not set up yet”.",
  },
  github: {
    who: "The owner of the GitHub repository, once", time: "About 5 minutes",
    parts: [{ title: "Give HQ a read-only key", steps: [
      { text: "On GitHub open Settings → Developer settings → Personal access tokens → Fine-grained tokens and press Generate new token.", link: { label: "Open tokens", href: "https://github.com/settings/personal-access-tokens" } },
      { text: "Name it Threadflo HQ and choose an expiry date. Under Repository access choose Only select repositories → threadflo." },
      { text: "Under Permissions add Pull requests with Read-only access, and nothing else you can change. Press Generate token and copy it." },
      { text: vercel("it"), code: "THREADFLO_MAP_GITHUB_TOKEN" },
      { text: redeploy }] }],
    check: "This row says Set up, and Today shows pull requests.",
    stop: "Delete the token on the same GitHub page.",
    know: ["When the token expires, make a new one and replace the value in Vercel. Put the date in Logistics.", "Macs do not use this key. Each uses its own sign-in, from gh auth login."],
  },
  settings: {
    who: "One person with access to Vercel", time: "A few minutes", 
    parts: [{ title: "Add a missing setting", steps: [
      { text: "In HQ open Logistics → Keys & settings. It names each setting and says what it is for.", link: { label: "Open Keys & settings", href: "/internal/control-room/map?area=logistics#logistics-settings" } },
      { text: vercel("the one that is missing") },
      { text: redeploy }] }],
    check: "Keys & settings says it is set.",
    know: ["Never paste a key into HQ, Slack, a chat or a screenshot."],
  },
};
