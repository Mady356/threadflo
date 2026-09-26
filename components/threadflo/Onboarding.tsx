"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { ONBOARDING_COUNTRIES, toE164 } from "@/lib/onboarding/phone";
import { BUSINESS_TYPES, INVITE_ROLES, ONBOARDING_LANGUAGES } from "@/lib/onboarding/policy";
import { Alert, Button } from "./ui";

const CITIES = ["Surat, Gujarat", "Jaipur, Rajasthan", "Varanasi, Uttar Pradesh", "Delhi", "Mumbai, Maharashtra", "Ahmedabad, Gujarat", "Ludhiana, Punjab"];

type InviteDraft = { fullName: string; countryCode: string; nationalNumber: string; role: string };
type SavedInvite = { fullName: string; role: string; joinPath: string | null; smsStatus: string };

function Mark() {
  return (
    <span className="tf-onboard-mark" aria-hidden="true">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
        <path d="M12 3c2 4 2 7 0 10-3-1-6-1-8 1 3-5 5-9 8-11Z" fill="currentColor" />
        <path d="M12 3c-2 4-2 7 0 10 3-1 6-1 8 1-3-5-5-9-8-11Z" fill="currentColor" opacity=".7" />
      </svg>
    </span>
  );
}

function Progress({ step }: { step: number }) {
  return (
    <div className="tf-progress" aria-label={`Step ${step} of 4`}>
      {[1, 2, 3, 4].map((item) => <span key={item} data-on={item <= step} />)}
    </div>
  );
}

function OtpBoxes({ value, onChange }: { value: string; onChange: (next: string) => void }) {
  const digits = value.padEnd(6, " ").slice(0, 6).split("");
  return (
    <div className="tf-otp">
      {digits.map((digit, index) => (
        <input
          key={index}
          inputMode="numeric"
          autoComplete={index === 0 ? "one-time-code" : "off"}
          aria-label={`Digit ${index + 1}`}
          maxLength={index === 0 ? 6 : 1}
          value={digit.trim()}
          onChange={(event) => {
            const raw = event.target.value.replace(/\D/g, "");
            if (raw.length > 1) {
              onChange(raw.slice(0, 6));
              return;
            }
            const next = value.padEnd(6, " ").split("");
            next[index] = raw || " ";
            onChange(next.join("").replace(/\s/g, "").slice(0, 6));
          }}
        />
      ))}
    </div>
  );
}

export function Onboarding() {
  const auth = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const next = searchParams.get("next") || "/";
  const [step, setStep] = useState<"welcome" | "owner" | "otp" | "business" | "invite" | "ready" | "join">("welcome");
  const [fullName, setFullName] = useState("");
  const [countryCode, setCountryCode] = useState("91");
  const [nationalNumber, setNationalNumber] = useState("");
  const [otp, setOtp] = useState("");
  const [cooldown, setCooldown] = useState(0);
  const [businessName, setBusinessName] = useState("");
  const [businessType, setBusinessType] = useState("manufacturer");
  const [city, setCity] = useState("Surat, Gujarat");
  const [language, setLanguage] = useState("en");
  const [invites, setInvites] = useState<InviteDraft[]>([{ fullName: "", countryCode: "91", nationalNumber: "", role: "admin" }]);
  const [saved, setSaved] = useState<SavedInvite[]>([]);
  const [inviteNote, setInviteNote] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [tone, setTone] = useState<"neutral" | "watch" | "urgent">("neutral");
  const [busy, setBusy] = useState(false);
  const [joinLink, setJoinLink] = useState("");
  const phone = useMemo(() => toE164(countryCode, nationalNumber), [countryCode, nationalNumber]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setTimeout(() => setCooldown((current) => current - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  useEffect(() => {
    const savedName = window.sessionStorage.getItem("tf-owner-name");
    if (savedName) setFullName(savedName);
  }, []);

  useEffect(() => {
    if (searchParams.get("step") === "invite" && auth.user?.businessId) setStep("invite");
  }, [auth.user?.businessId, searchParams]);

  useEffect(() => {
    if (auth.status !== "authenticated") return;
    if (auth.user?.businessId && (step === "welcome" || step === "invite" || step === "ready")) return;
    if (!auth.user?.businessId && (step === "welcome" || step === "owner" || step === "otp")) setStep("business");
  }, [auth.status, auth.user?.businessId, step]);

  const sendCode = async () => {
    setMessage(null);
    if (fullName.trim().length < 2) {
      setTone("urgent");
      setMessage("Enter your full name.");
      return;
    }
    window.sessionStorage.setItem("tf-owner-name", fullName.trim());
    if (!phone) {
      setTone("urgent");
      setMessage("Enter a valid mobile number.");
      return;
    }
    if (!isSupabaseConfigured()) {
      setTone("watch");
      setMessage("Supabase is not configured, so no SMS was sent.");
      return;
    }
    setBusy(true);
    try {
      const response = await fetch("/api/onboarding/otp/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone }),
      });
      const data = await response.json();
      if (!response.ok || !data.sent) {
        setTone(data.code === "sms_provider_unconfigured" ? "watch" : "urgent");
        setMessage(data.error || "The code was not sent.");
        return;
      }
      setCooldown(data.cooldownSeconds || 30);
      setStep("otp");
      setTone("neutral");
      setMessage(`A code was sent to ${phone}.`);
    } finally {
      setBusy(false);
    }
  };

  const verifyCode = async () => {
    if (!phone || otp.length !== 6) {
      setTone("urgent");
      setMessage("Enter the 6-digit code.");
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const supabase = createSupabaseBrowserClient();
      const { error } = await supabase.auth.verifyOtp({ phone, token: otp, type: "sms" });
      if (error) {
        setTone("urgent");
        setMessage(error.message || "That code is incorrect or expired.");
        return;
      }
      await auth.refreshSession();
      setStep("business");
      setMessage(null);
    } finally {
      setBusy(false);
    }
  };

  const createBusiness = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch("/api/onboarding/business", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName,
          businessName,
          businessTypes: [businessType],
          city,
          language,
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        setTone("urgent");
        setMessage(data.error || "The business was not created.");
        return;
      }
      await auth.refreshSession();
      setStep("invite");
    } finally {
      setBusy(false);
    }
  };

  const sendInvites = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch("/api/onboarding/invitations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ members: invites }),
      });
      const data = await response.json();
      if (!response.ok) {
        setTone("urgent");
        setMessage(data.error || "Invitations were not saved.");
        return;
      }
      setSaved((data.invitations || []).map((item: SavedInvite) => ({
        fullName: item.fullName,
        role: item.role,
        joinPath: item.joinPath,
        smsStatus: item.smsStatus,
      })));
      setInviteNote(data.message || "Invitations are saved. No SMS was sent.");
      setStep("ready");
    } finally {
      setBusy(false);
    }
  };

  const footer = (children: React.ReactNode) => <footer className="tf-footer">{children}</footer>;

  if (step === "welcome") {
    return (
      <section className="tf-onboard">
        <div className="tf-safe-top" />
        <div className="tf-body">
          <Mark />
          <h1 className="tf-wordmark">Threadflo</h1>
          <h2>Run your business together</h2>
          <p className="tf-sub">Simple tools for an Indian textile business. Purchase, production, sales and the product master stay in one workspace.</p>
          {auth.user?.businessId ? <Alert title="You already have a workspace">{auth.user.businessName || "Open the dashboard to continue."}</Alert> : null}
        </div>
        {footer(
          <>
            {auth.user?.businessId ? <Link className="tf-button tf-primary" href={next}>Go to dashboard</Link> : <Button variant="primary" onClick={() => setStep("owner")}>Continue as owner</Button>}
            <Button onClick={() => setStep("join")}>Join a business</Button>
            <p className="tf-sub" style={{ textAlign: "center" }}>Already have an account? <Link className="tf-link" href={`/login?next=${encodeURIComponent(next)}`}>Sign in</Link></p>
          </>,
        )}
        <div className="tf-textile" />
      </section>
    );
  }

  if (step === "join") {
    return (
      <section className="tf-onboard">
        <div className="tf-safe-top" />
        <div className="tf-body">
          <Progress step={1} />
          <h1>Join a business</h1>
          <p className="tf-sub">Open the invitation link from your owner, or paste it here. Entering a phone number does not grant access.</p>
          <label className="tf-fields">
            <span className="tf-field"><span>Invitation link</span><input value={joinLink} onChange={(event) => setJoinLink(event.target.value)} placeholder="https://…/join/…" /></span>
          </label>
        </div>
        {footer(
          <>
            <Button variant="primary" onClick={() => {
              const match = joinLink.match(/\/join\/([^/?#]+)/);
              if (!match) {
                setTone("urgent");
                setMessage("Paste the full invitation link.");
                return;
              }
              router.push(`/join/${match[1]}`);
            }}>Continue</Button>
            <Button onClick={() => setStep("welcome")}>Back</Button>
            {message ? <Alert title={message} tone={tone} /> : null}
          </>,
        )}
      </section>
    );
  }

  if (step === "owner" || step === "otp") {
    return (
      <section className="tf-onboard">
        <div className="tf-safe-top" />
        <div className="tf-body">
          <Progress step={1} />
          <h1>Let&apos;s set up your account</h1>
          <p className="tf-sub">Enter your details to create your owner account.</p>
          <div className="tf-fields">
            <label className="tf-field"><span>Full name</span><input value={fullName} onChange={(event) => setFullName(event.target.value)} autoComplete="name" /></label>
            <label className="tf-field"><span>Country</span>
              <select value={countryCode} onChange={(event) => setCountryCode(event.target.value)}>
                {ONBOARDING_COUNTRIES.map((country) => <option key={country.code} value={country.code}>{country.label}</option>)}
              </select>
            </label>
            <label className="tf-field"><span>Phone number</span><input inputMode="tel" autoComplete="tel" value={nationalNumber} onChange={(event) => setNationalNumber(event.target.value)} placeholder="98765 43210" /></label>
          </div>
          {step === "otp" ? (
            <>
              <p className="tf-sub">Enter the 6-digit code{phone ? ` sent to ${phone}` : ""}.</p>
              <OtpBoxes value={otp} onChange={setOtp} />
              <button className="tf-link" type="button" disabled={busy || cooldown > 0} onClick={sendCode}>
                {cooldown > 0 ? `Resend code in 00:${String(cooldown).padStart(2, "0")}` : "Resend code"}
              </button>
            </>
          ) : null}
          {message ? <Alert title={message} tone={tone} /> : null}
        </div>
        {footer(
          <>
            {step === "owner" ? <Button variant="primary" disabled={busy || fullName.trim().length < 2} onClick={sendCode}>{busy ? "Sending…" : "Send OTP"}</Button> : <Button variant="primary" disabled={busy} onClick={verifyCode}>{busy ? "Checking…" : "Verify"}</Button>}
            <Button onClick={() => setStep(step === "otp" ? "owner" : "welcome")}>Back</Button>
          </>,
        )}
      </section>
    );
  }

  if (step === "business") {
    return (
      <section className="tf-onboard">
        <div className="tf-safe-top" />
        <div className="tf-body">
          <Progress step={2} />
          <h1>Create your business</h1>
          <p className="tf-sub">This will be your workspace for your team.</p>
          <div className="tf-fields">
            <label className="tf-field"><span>Business name</span><input value={businessName} onChange={(event) => setBusinessName(event.target.value)} /></label>
            <label className="tf-field"><span>City</span>
              <input list="tf-cities" value={city} onChange={(event) => setCity(event.target.value)} />
            </label>
            <label className="tf-field"><span>Language</span>
              <select value={language} onChange={(event) => setLanguage(event.target.value)}>
                {ONBOARDING_LANGUAGES.map((item) => <option key={item.code} value={item.code}>{item.label}</option>)}
              </select>
            </label>
          </div>
          <datalist id="tf-cities">{CITIES.map((item) => <option key={item} value={item} />)}</datalist>
          <p className="tf-eyebrow">Business type</p>
          <div className="tf-choice">
            {BUSINESS_TYPES.map((type) => (
              <button key={type} type="button" className="tf-chip" aria-pressed={businessType === type} onClick={() => setBusinessType(type)}>
                {type[0].toUpperCase() + type.slice(1)}
              </button>
            ))}
          </div>
          {message ? <Alert title={message} tone={tone} /> : null}
        </div>
        {footer(<Button variant="primary" disabled={busy || businessName.trim().length < 2} onClick={createBusiness}>{busy ? "Creating…" : "Create business"}</Button>)}
      </section>
    );
  }

  if (step === "invite") {
    return (
      <section className="tf-onboard">
        <div className="tf-safe-top" />
        <div className="tf-body">
          <Progress step={3} />
          <h1>Invite your team</h1>
          <p className="tf-sub">Add staff with their phone numbers. You can also do this later. An invitation does not give access until they verify that phone.</p>
          <div className="tf-fields">
            {invites.map((invite, index) => (
              <div className="tf-invite" key={index}>
                <label className="tf-field"><span>Name</span><input value={invite.fullName} onChange={(event) => setInvites((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, fullName: event.target.value } : row))} /></label>
                <label className="tf-field"><span>Phone</span><input inputMode="tel" value={invite.nationalNumber} onChange={(event) => setInvites((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, nationalNumber: event.target.value } : row))} placeholder="98765 11111" /></label>
                <label className="tf-field"><span>Role</span>
                  <select value={invite.role} onChange={(event) => setInvites((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, role: event.target.value } : row))}>
                    {INVITE_ROLES.map((role) => <option key={role} value={role}>{role[0].toUpperCase() + role.slice(1)}</option>)}
                  </select>
                </label>
                {invites.length > 1 ? <button type="button" className="tf-link" onClick={() => setInvites((rows) => rows.filter((_, rowIndex) => rowIndex !== index))}>Remove</button> : null}
              </div>
            ))}
          </div>
          <Button onClick={() => setInvites((rows) => [...rows, { fullName: "", countryCode: "91", nationalNumber: "", role: "purchase" }])}>Add another member</Button>
          {message ? <Alert title={message} tone={tone} /> : null}
        </div>
        {footer(
          <>
            <Button variant="primary" disabled={busy} onClick={sendInvites}>{busy ? "Saving…" : "Send invites"}</Button>
            <Button onClick={() => { setSaved([]); setInviteNote("No invitations were sent."); setStep("ready"); }}>Skip for now</Button>
          </>,
        )}
      </section>
    );
  }

  return (
    <section className="tf-onboard">
      <div className="tf-safe-top" />
      <div className="tf-body">
        <Progress step={4} />
        <Mark />
        <h1>You&apos;re all set</h1>
        <p className="tf-sub">Your business is ready on Threadflo. Pending invitations are not the same as people who have joined.</p>
        <div className="tf-list">
          <div className="tf-row"><span className="tf-grow"><span className="tf-name">Owner account created</span><span className="tf-meta">{fullName || auth.user?.name || "Owner"}</span></span></div>
          <div className="tf-row"><span className="tf-grow"><span className="tf-name">{saved.length} invitation{saved.length === 1 ? "" : "s"} recorded</span><span className="tf-meta">{inviteNote || "Nobody has joined yet."}</span></span></div>
          <div className="tf-row"><span className="tf-grow"><span className="tf-name">Workspace ready</span><span className="tf-meta">{businessName || auth.user?.businessName || "Your business"}</span></span></div>
        </div>
        {saved.filter((item) => item.joinPath).length ? (
          <div className="tf-list">
            {saved.filter((item) => item.joinPath).map((item) => (
              <div className="tf-row" key={item.joinPath}>
                <span className="tf-grow"><span className="tf-name">{item.fullName}</span><span className="tf-meta">{item.role} · link ready · SMS not sent</span></span>
              </div>
            ))}
          </div>
        ) : null}
      </div>
      {footer(<Link className="tf-button tf-primary" href={next.startsWith("/") ? next : "/"}>Go to dashboard</Link>)}
      <div className="tf-textile" />
    </section>
  );
}
