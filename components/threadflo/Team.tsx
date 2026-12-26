"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useState } from "react";
import { Facts } from "@/components/auth/StartScreen";
import { useAuth } from "@/lib/auth";
import { formatPhone } from "@/lib/communications/phone";
import { accessLabel, WIDER_ACCESS, WORK_ACCESS } from "@/lib/onboarding/access";
import type { InviteRole } from "@/lib/onboarding/policy";
import { MoreSurface } from "./MoreSurface";
import { useWhileOpen } from "./useWhileOpen";
import { Alert, Badge, Button, DirectoryRecord, Sheet } from "./ui";
import "./team.css";

const QrCode = dynamic(() => import("./QrCode"), { ssr: false, loading: () => <p role="status">Drawing the code…</p> });

type Member = { userId: string; name: string; role: string; mobile: string | null; email: string | null; joinedAt: string | null; addedBy: string | null };
type Invitation = {
  id: string; name: string; role: string; phone: string | null; status: string; expiresAt: string;
  request: { userId: string; name: string | null; email: string; mobile: string } | null;
};
type TeamData = {
  canManageTeam: boolean; canAdd: boolean; members?: Member[]; invitations?: Invitation[];
  businesses: { businessId: string; role: string; name: string }[]; activeBusinessId: string | null; you: { id: string; email: string | null };
};
type View = { kind: "list" } | { kind: "add" } | { kind: "member"; id: string } | { kind: "invitation"; id: string };

/** The link opens the address this screen is on, whatever the server calls itself. */
const shareable = (joinPath: string) => new URL(new URL(joinPath, window.location.origin).pathname, window.location.origin).href;
const readable = (mobile: string) => formatPhone(mobile.replace(/\D/g, ""));
const day = (value: string) => new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
async function call(path: string, method: string, body?: unknown) {
  const response = await fetch(path, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Error(data.error || "That was not saved. Try again.");
  return data;
}

function AccessChoices({ value, onChange, disabled }: { value: string; onChange: (role: InviteRole) => void; disabled?: boolean }) {
  return <>{([["Can work on", WORK_ACCESS], ["Or give wider access", WIDER_ACCESS]] as const).map(([title, choices]) => (
    <fieldset key={title} className="tf-team-choices" disabled={disabled}>
      <legend>{title}</legend>
      {choices.map((choice) => <label key={choice.role}>
        <input type="radio" name="access" value={choice.role} checked={value === choice.role} onChange={() => onChange(choice.role)} />
        <span><strong>{choice.title}</strong><small>{choice.detail}</small></span>
      </label>)}
    </fieldset>
  ))}</>;
}

/** Who can sign in to this business. Employees, under More, is a separate list of names. Figma page 90, O3. */
export function Team() {
  const { refreshSession } = useAuth();
  const [team, setTeam] = useState<TeamData | null>(null);
  const [view, setView] = useState<View>({ kind: "list" });
  // A link can only be shown when it is made: the server keeps no copy it could show again.
  const [links, setLinks] = useState<Record<string, string>>({});
  const [name, setName] = useState(""), [role, setRole] = useState<InviteRole | "">("");
  const [qr, setQr] = useState(false), [ask, setAsk] = useState<"remove" | "access" | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");

  const load = useCallback(async () => setTeam(await call("/api/team", "GET") as TeamData), []);
  useEffect(() => { void load().catch((reason: Error) => setError(reason.message)); }, [load]);

  // Someone may be joining on the phone beside this one.
  useWhileOpen(() => { if (!busy) void load().catch(() => undefined); }, 8_000, Boolean(team?.canAdd && team.invitations?.some((row) => row.status === "pending" || row.request)));

  const go = (next: View) => { setView(next); setQr(false); setAsk(null); setError(""); setNotice(""); window.scrollTo(0, 0); };
  /** Runs one change, then shows the team as the server has it. */
  async function act(work: () => Promise<void>) {
    setBusy(true); setError(""); setNotice("");
    try { await work(); }
    catch (reason) { setError((reason as Error).message); await load().catch(() => undefined); }
    finally { setBusy(false); }
  }

  const problem = error ? <Alert title={error} tone="urgent" /> : null, said = notice ? <Alert title={notice} /> : null;
  const members = team?.members || [], invitations = team?.invitations || [];
  const back = () => go({ kind: "list" });

  if (view.kind === "add") return <MoreSurface title="Add a person" onBack={back} node="3175:2845" className="tf-team"
    footer={<Button variant="primary" loading={busy} disabled={name.trim().length < 2 || !role} onClick={() => void act(async () => {
      const body = await call("/api/onboarding/invitations", "POST", { members: [{ fullName: name, role }] });
      const made = body.invitations[0];
      setLinks((all) => ({ ...all, [made.id]: shareable(made.joinPath) }));
      await load(); go({ kind: "invitation", id: made.id }); setName(""); setRole("");
    })}>{busy ? "Creating…" : "Create link"}</Button>}>
    <label className="tf-start-field"><span>Name</span><input value={name} maxLength={120} disabled={busy} onChange={(event) => setName(event.target.value)} />
      <small>They sign in with Google and give their own mobile number when they join.</small></label>
    <AccessChoices value={role} onChange={setRole} disabled={busy} />
    {problem}
  </MoreSurface>;

  const member = view.kind === "member" ? members.find((row) => row.userId === view.id) : undefined;
  if (member) {
    const you = member.userId === team?.you.id, business = team?.businesses.find((row) => row.businessId === team.activeBusinessId)?.name || "this business";
    return <MoreSurface title={member.name} onBack={back} node="3175:3087" className="tf-team">
      {member.joinedAt ? <Badge>Joined {day(member.joinedAt)}</Badge> : null}
      <Facts rows={[["Signs in with", (you ? team?.you.email : member.email) || "Not recorded"], ["Mobile number, as typed", member.mobile ? readable(member.mobile) : "Not given"],
        ["Can work on", accessLabel(member.role)], ...(member.addedBy ? [["Added by", member.addedBy] as [string, string]] : [])]} />
      {said}{problem}
      {member.role === "owner" ? null : <>
        <div><Button variant="contextual" disabled={busy} onClick={() => { setRole(member.role as InviteRole); setAsk("access"); }}>Change access</Button></div>
        <Button variant="danger" disabled={busy} onClick={() => setAsk("remove")}>Remove from {business}</Button>
        <p className="tf-start-note">Removing ends their access. What they recorded stays under their name.</p>
      </>}
      {ask === "access" ? <Sheet title="Change access" onClose={() => setAsk(null)} paused={busy}>
        <AccessChoices value={role} onChange={setRole} disabled={busy} />
        <Button variant="primary" loading={busy} disabled={!role || role === member.role} onClick={() => void act(async () => {
          await call(`/api/team/members/${member.userId}`, "PATCH", { role }); await load(); setAsk(null); setNotice("Access changed.");
        })}>Save</Button>
      </Sheet> : null}
      {ask === "remove" ? <Sheet title={`Remove ${member.name}?`} onClose={() => setAsk(null)} paused={busy}>
        <p>They will not be able to open {business}. What they recorded stays under their name.</p>
        <Button variant="danger" loading={busy} onClick={() => void act(async () => {
          await call(`/api/team/members/${member.userId}`, "DELETE"); await load(); go({ kind: "list" }); setNotice(`${member.name} was removed.`);
        })}>Remove</Button>
        <Button disabled={busy} onClick={() => setAsk(null)}>Keep</Button>
      </Sheet> : null}
    </MoreSurface>;
  }

  const invitation = view.kind === "invitation" ? invitations.find((row) => row.id === view.id) : undefined;
  if (invitation?.request) {
    const { request } = invitation, decide = (letIn: boolean) => void act(async () => {
      await call(`/api/team/invitations/${invitation.id}`, "POST", { action: letIn ? "let_in" : "decline", requesterId: request.userId });
      await load();
      if (letIn) { go({ kind: "list" }); setNotice(`${invitation.name} is in.`); }
      else go({ kind: "invitation", id: invitation.id });
    });
    return <MoreSurface title={invitation.name} onBack={back} node="3184:3305" className="tf-team"
      footer={<><Button variant="primary" loading={busy} onClick={() => decide(true)}>Let in</Button><Button disabled={busy} onClick={() => decide(false)}>Not them</Button></>}>
      <Badge tone="watch">Asking to join</Badge>
      <Facts rows={[["Name on the account", request.name || "Not given"], ["Signed in with", request.email], ["Mobile number, as typed", readable(request.mobile)], ["Will work on", accessLabel(invitation.role)]]} />
      <p className="tf-start-note">Is this the person you sent the link to? The email is confirmed. Nobody has checked the mobile number.</p>
      {problem}
    </MoreSurface>;
  }
  if (invitation) {
    const link = links[invitation.id], open = invitation.status === "pending", byPhone = Boolean(invitation.phone);
    const renew = () => void act(async () => {
      const body = await call(`/api/team/invitations/${invitation.id}`, "POST", { action: "resend" });
      setLinks((all) => ({ ...all, [invitation.id]: shareable(body.joinPath) })); await load(); setNotice("New link ready.");
    });
    const share = () => void act(async () => {
      const text = `Join us on threadflo: ${link}`;
      if (navigator.share) { try { await navigator.share({ text }); return; } catch (reason) { if ((reason as Error).name === "AbortError") return; } }
      try { await navigator.clipboard.writeText(link); } catch { throw Error("Could not copy the link. Show the QR code instead."); }
      setNotice("Link copied. Paste it in their chat.");
    });
    return <MoreSurface title={invitation.name} onBack={back} node="3175:2929" className="tf-team"
      footer={link ? <><Button variant="primary" disabled={busy} onClick={share}>Share link</Button><Button disabled={busy} onClick={() => setQr(true)}>Show QR code</Button></>
        : <Button variant="primary" loading={busy} onClick={renew}>New link</Button>}>
      <Badge tone={open ? "neutral" : "watch"}>{open ? "Waiting to join" : invitation.status === "declined" ? "Turned down" : "Link ran out"}</Badge>
      <Facts rows={[["Can work on", accessLabel(invitation.role)], ...(invitation.status === "declined" ? [] : [[open ? "Link works until" : "Link ran out", day(invitation.expiresAt)] as [string, string]]), ...(invitation.phone ? [["Phone", readable(invitation.phone)] as [string, string]] : [])]} />
      <p className="tf-start-note">{byPhone ? "They join with a code sent to this phone." : link ? "The link works once. When it is used, you see who it is and let them in."
        : open ? "To share it again, make a new link. The one already sent will stop working."
        : invitation.status === "declined" ? "They were not let in. Make a new link for the right person." : "Make a new link to ask them again."}</p>
      {said}{problem}
      <Button variant="danger" disabled={busy} onClick={() => void act(async () => {
        await call(`/api/team/invitations/${invitation.id}`, "POST", { action: "revoke" }); await load(); go({ kind: "list" }); setNotice(`The invitation for ${invitation.name} was cancelled.`);
      })}>Cancel invitation</Button>
      {qr && link ? <Sheet title="Scan to join" onClose={() => setQr(false)}>
        <QrCode value={link} label={`QR code for ${invitation.name} to join`} />
        <p className="tf-start-note tf-team-centre">Ask {invitation.name.split(" ")[0]} to point their phone camera at this. It works once.</p>
        <Button onClick={() => setQr(false)}>Done</Button>
      </Sheet> : null}
    </MoreSurface>;
  }

  const asking = invitations.filter((row) => row.request), waiting = invitations.filter((row) => !row.request);
  return <MoreSurface title="Team" node="3175:3026" className="tf-team" action={team?.canAdd ? <Button className="tf-new-action" aria-label="Add a person" onClick={() => go({ kind: "add" })}>+ Add</Button> : null}>
    {said}{problem}
    {!team && !error ? <p role="status">Loading the team…</p> : null}
    {!team && error ? <Button onClick={() => { setError(""); void load().catch((reason: Error) => setError(reason.message)); }}>Try again</Button> : null}
    {team && team.businesses.length > 1 ? <label className="tf-start-field"><span>Business open now</span>
      <select value={team.activeBusinessId || ""} disabled={busy} onChange={(event) => { const businessId = event.target.value; void act(async () => {
        await call("/api/team/active", "POST", { businessId }); await refreshSession(); await load();
      }); }}>{team.businesses.map((row) => <option key={row.businessId} value={row.businessId}>{row.name}</option>)}</select></label> : null}
    {team?.canManageTeam ? <>
      {asking.length ? <section className="tf-team-group" aria-label="Asking to join"><h2>Asking to join</h2>
        {asking.map((row) => <DirectoryRecord key={row.id} name={row.name} detail={`${accessLabel(row.role)} · ${row.request!.email}`} value="Check" onClick={() => go({ kind: "invitation", id: row.id })} />)}</section> : null}
      <section className="tf-team-group" aria-label="People"><h2>People</h2>
        {members.map((row) => <DirectoryRecord key={row.userId} name={row.name} detail={row.userId === team.you.id ? `You · ${accessLabel(row.role)}` : accessLabel(row.role)} onClick={() => go({ kind: "member", id: row.userId })} />)}</section>
      {waiting.length ? <section className="tf-team-group" aria-label="Waiting to join"><h2>Waiting to join</h2>
        {waiting.map((row) => <DirectoryRecord key={row.id} name={row.name} value={row.status === "pending" ? "Waiting" : "New link"} onClick={() => go({ kind: "invitation", id: row.id })}
          detail={`${accessLabel(row.role)} · ${row.status === "pending" ? `link works until ${day(row.expiresAt)}` : row.status === "declined" ? "turned down" : `link ran out ${day(row.expiresAt)}`}`} />)}</section> : null}
      {team.canAdd ? <Alert title="Employees are a separate list">More, Employees keeps staff names and roles. Only people added here can sign in.</Alert>
        : <p className="tf-start-note">Adding people is not available yet.</p>}
    </> : team && team.businesses.length === 1 ? <p className="tf-start-note">You work in {team.businesses[0].name}. The owner manages who can sign in.</p> : null}
  </MoreSurface>;
}
