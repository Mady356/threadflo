"use client";

import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/lib/auth";
import { INVITE_ROLES } from "@/lib/onboarding/policy";
import { Alert, Button, Screen } from "./ui";

type Member = { user_id: string; full_name: string; role: string };
type Invitation = { id: string; full_name: string; phone_e164: string; role: string; status: string; sms_status: string; expires_at: string };
type BusinessChoice = { businessId: string; role: string; name: string };

export function Team() {
  const { refreshSession } = useAuth();
  const [canManageTeam, setCanManageTeam] = useState(false);
  const [members, setMembers] = useState<Member[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [businesses, setBusinesses] = useState<BusinessChoice[]>([]);
  const [activeBusinessId, setActiveBusinessId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [tone, setTone] = useState<"neutral" | "watch" | "urgent">("neutral");

  const load = useCallback(async () => {
    const response = await fetch("/api/team");
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not load the team");
    setCanManageTeam(Boolean(data.canManageTeam));
    setMembers(data.members || []);
    setInvitations(data.invitations || []);
    setBusinesses(data.businesses || []);
    setActiveBusinessId(data.activeBusinessId || null);
  }, []);

  useEffect(() => {
    void load().catch((error: unknown) => {
      setTone("urgent");
      setMessage(error instanceof Error ? error.message : "Could not load the team");
    });
  }, [load]);

  const act = async (path: string, init: RequestInit) => {
    setMessage(null);
    const response = await fetch(path, { ...init, headers: { "Content-Type": "application/json", ...(init.headers || {}) } });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      setTone("urgent");
      setMessage(data.error || "That change was not saved.");
      return;
    }
    if (data.joinPath) {
      setTone("watch");
      setMessage(`New link ready. No SMS was sent. ${data.joinPath}`);
    }
    if (path === "/api/team/active") await refreshSession();
    await load();
  };

  return (
    <Screen title="Team" back="/more" detail>
      {message ? <Alert title={message} tone={tone} /> : null}
      {businesses.length > 1 ? (
        <label className="tf-fields">
          <span className="tf-field"><span>Active business</span>
            <select value={activeBusinessId || ""} onChange={(event) => act("/api/team/active", { method: "POST", body: JSON.stringify({ businessId: event.target.value }) })}>
              {businesses.map((business) => <option key={business.businessId} value={business.businessId}>{business.name}</option>)}
            </select>
          </span>
        </label>
      ) : null}
      {canManageTeam ? <>
        <p className="tf-eyebrow">People</p>
        <div className="tf-list">
          {members.map((member) => (
            <div className="tf-row" key={member.user_id}>
              <span className="tf-grow">
                <span className="tf-name">{member.full_name}</span>
                <span className="tf-meta">{member.role}</span>
              </span>
              {member.role === "owner" ? null : (
                <select aria-label={`Role for ${member.full_name}`} value={member.role} onChange={(event) => act(`/api/team/members/${member.user_id}`, { method: "PATCH", body: JSON.stringify({ role: event.target.value }) })}>
                  {INVITE_ROLES.map((role) => <option key={role} value={role}>{role}</option>)}
                </select>
              )}
              {member.role === "owner" ? null : <Button onClick={() => act(`/api/team/members/${member.user_id}`, { method: "DELETE" })}>Remove</Button>}
            </div>
          ))}
        </div>
        <p className="tf-eyebrow">Invitations</p>
        <div className="tf-list">
          {invitations.map((invitation) => (
            <div className="tf-row" key={invitation.id}>
              <span className="tf-grow">
                <span className="tf-name">{invitation.full_name}</span>
                <span className="tf-meta">{invitation.role} · {invitation.status} · {invitation.sms_status === "not_configured" ? "SMS not sent" : invitation.sms_status}</span>
              </span>
              {invitation.status === "pending" ? (
                <>
                  <Button onClick={() => act(`/api/team/invitations/${invitation.id}`, { method: "POST", body: JSON.stringify({ action: "resend" }) })}>New link</Button>
                  <Button onClick={() => act(`/api/team/invitations/${invitation.id}`, { method: "POST", body: JSON.stringify({ action: "revoke" }) })}>Revoke</Button>
                </>
              ) : null}
            </div>
          ))}
          {!invitations.length ? <div className="tf-row"><span className="tf-meta">No invitations yet.</span></div> : null}
        </div>
        <Button onClick={() => { window.location.href = "/welcome?step=invite"; }}>Invite someone</Button>
      </> : businesses.length === 1 ? <p className="tf-sub">Active business · {businesses[0].name}</p> : null}
    </Screen>
  );
}
