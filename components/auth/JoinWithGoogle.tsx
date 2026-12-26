"use client";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { useWhileOpen } from "@/components/threadflo/useWhileOpen";
import { Alert, ActionLink, Button } from "@/components/threadflo/ui";
import { useAuth } from "@/lib/auth";
import { accessLabel, firstScreen } from "@/lib/onboarding/access";
import { GoogleButton } from "./GoogleButton";
import { MobileField, type Mobile } from "./MobileField";
import { Facts, StartScreen } from "./StartScreen";

export type JoinPreview = {
  businessName: string; role: string; inviteeName: string; inviterName: string | null; status: string; expiresAt: string;
  acceptedForViewer: boolean; needsSwitch: boolean; verify: "phone" | "google"; viewer: { email: string | null } | null;
};
const day = (value: string) => new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });

/** A one-use link: sign in with Google, type a mobile number, and wait for the owner. Figma page 90, O4. */
export function JoinWithGoogle({ token, preview, reload, switchedOn }: { token: string; preview: JoinPreview; reload: () => Promise<void>; switchedOn: boolean }) {
  const auth = useAuth(), stopped = useSearchParams().get("google") === "stopped";
  const [mobile, setMobile] = useState<Mobile>({ country: "91", number: "" });
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [member, setMember] = useState(false);
  const owner = preview.inviterName || "The owner", first = preview.inviterName?.split(" ")[0] || "the owner";
  const account = auth.user?.email || preview.viewer?.email || "";

  async function ask() {
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/onboarding/invitations/${encodeURIComponent(token)}/request`, { method: "POST",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ countryCode: mobile.country, mobile: mobile.number }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw Error(body.error || "Could not send your request. Try again.");
      if (body.status === "member") setMember(true); else await reload();
    } catch (reason) { setError((reason as Error).message); }
    finally { setBusy(false); }
  }
  async function again() {
    setBusy(true); setError("");
    try { await reload(); } catch (reason) { setError((reason as Error).message); }
    finally { setBusy(false); }
  }
  // The owner is often standing next to them: the phone moves on by itself once they are let in.
  useWhileOpen(() => { if (!busy) void reload().catch(() => undefined); }, 8_000, preview.status === "requested" && !preview.acceptedForViewer);
  const problem = error ? <p className="tf-start-error" role="alert">{error}</p> : null;

  if (member) return <StartScreen title={`You are already in ${preview.businessName}`} footer={<ActionLink variant="primary" href="/">Open threadflo</ActionLink>}>
    <p>Signed in as {account}. The link is still unused: it is for someone else.</p>
  </StartScreen>;

  if (preview.acceptedForViewer) {
    const open = firstScreen(preview.role);
    return <StartScreen title={`You are in ${preview.businessName}`} node="3176:3066" footer={<Button variant="primary" loading={busy}
      // A full load: the session was opened before there was a business to show.
      onClick={() => { setBusy(true); window.location.assign(preview.needsSwitch ? "/more/team" : open.href); }}>{preview.needsSwitch ? "Choose the business" : open.label}</Button>}>
      <Facts rows={[["Signed in as", preview.inviteeName], ["Can work on", accessLabel(preview.role)], ["Added by", owner]]} />
      {preview.needsSwitch ? <Alert title="You have another business open">Choose {preview.businessName} in Team to work in it.</Alert>
        : <Alert title="Add threadflo to your home screen">In your browser’s menu, choose Add to Home screen. It then opens like any other app.</Alert>}
    </StartScreen>;
  }

  if (preview.status === "requested") return <StartScreen title={`Waiting for ${first}`} node="3184:3371" footer={<Button loading={busy} onClick={() => void again()}>{busy ? "Checking…" : "Check again"}</Button>}>
    <Alert title={`${owner} needs to let you in`}>Your name is in Team, under More. If you are together, ask them to open it.</Alert>
    <p>You can close this. Open threadflo again once you have been let in.</p>{problem}
  </StartScreen>;

  if (preview.status === "declined") return <StartScreen title="You were not let in" footer={<ActionLink href="/">Open threadflo</ActionLink>}>
    <Alert title={`${owner} turned down your request`} tone="watch">If that was a mistake, ask {first} for a new link.</Alert>
  </StartScreen>;

  if (preview.status !== "pending" || !switchedOn) {
    const why = !switchedOn ? "Joining is not available yet" : preview.status === "expired" ? `It ran out on ${day(preview.expiresAt)}`
      : preview.status === "revoked" ? "It was cancelled" : "It has already been used";
    return <StartScreen title="This link no longer works" node="3176:3125" footer={<ActionLink href="/login">Log in</ActionLink>}>
      <Alert title={why} tone="watch">{switchedOn ? "Links work once, for 7 days. " : ""}Ask {owner === "The owner" ? "the owner" : owner} for a new one.</Alert>
      <p>Already joined? Log in with the Google account you used.</p>
    </StartScreen>;
  }

  if (auth.status === "loading") return <StartScreen title={`Join ${preview.businessName}`}><p role="status">Checking your account…</p></StartScreen>;

  if (auth.status !== "authenticated") return <StartScreen title={`Join ${preview.businessName}`} node="3176:3016" footer={<GoogleButton next={`/join/${token}`} />}>
    <div className="tf-start-card"><strong>{owner} added you</strong><span>{preview.inviteeName} · can work on {accessLabel(preview.role)}</span></div>
    <p>Use the Google account on your phone. There is no password to make.</p>
    <p>No Google account? Choose Create account when Google opens. It is free.</p>
    {stopped ? <p className="tf-start-error" role="alert">Google did not sign you in. Try again.</p> : null}
  </StartScreen>;

  return <StartScreen title="Your mobile number" node="3184:3354" footer={<>
    <Button variant="primary" loading={busy} disabled={!mobile.number.trim()} onClick={() => void ask()}>{busy ? "Sending…" : "Ask to join"}</Button>
    <Button disabled={busy} onClick={() => void auth.signOut()}>Use another account</Button></>}>
    <p>Signed in as {account}. You are joining {preview.businessName}.</p>
    <MobileField value={mobile} onChange={setMobile} disabled={busy} hint={`So ${first} can reach you. We don’t send a code.`} />
    {problem}
  </StartScreen>;
}
