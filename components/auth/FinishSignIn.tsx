"use client";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Alert, Button } from "@/components/threadflo/ui";
import { MoreSurface } from "@/components/threadflo/MoreSurface";
import { useWhileOpen } from "@/components/threadflo/useWhileOpen";
import { useAuth } from "@/lib/auth";
import { MobileField, type Mobile } from "./MobileField";
import { StartScreen } from "./StartScreen";
import "@/components/threadflo/team.css";

type JoinRequest = { status: "requested" | "declined"; businessName: string; inviterName: string | null };

/** Signed in, with no business open: waiting to be let in, or naming a new business. */
export function FinishSignIn() {
  const auth = useAuth(), router = useRouter(), { refreshSession } = auth;
  const [request, setRequest] = useState<JoinRequest | null | undefined>(undefined);
  const [account, setAccount] = useState<{ email: string } | null>(null);
  const [business, setBusiness] = useState(""), [name, setName] = useState(""), [mobile, setMobile] = useState<Mobile>({ country: "91", number: "" });
  const [own, setOwn] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState("");

  const check = useCallback(async () => {
    setError("");
    try {
      const response = await fetch("/api/onboarding/request", { cache: "no-store" }), body = await response.json();
      if (!response.ok) throw Error(body.error);
      setRequest(body.request); setAccount({ email: body.email }); setName((current) => current || body.name || "");
    } catch (reason) { setError((reason as Error).message || "Could not check your request. Try again."); }
  }, []);
  useEffect(() => {
    if (auth.status === "authenticated" && auth.user?.businessId) router.replace("/");
    else if (auth.status === "authenticated") void check();
    else if (auth.status !== "loading") router.replace("/login");
  }, [auth.status, auth.user?.businessId, check, router]);

  useWhileOpen(() => { void refreshSession(); void check(); }, 8_000, request?.status === "requested" && !own && !auth.user?.businessId);

  async function create() {
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/onboarding/business", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ businessName: business, fullName: name, countryCode: mobile.country, mobile: mobile.number }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw Error(body.error || "Could not create the business. Try again.");
      // A full load, so every screen starts with the new business.
      window.location.replace(body.created ? "/more/setup" : "/");
    } catch (reason) { setError((reason as Error).message); setBusy(false); }
  }
  async function leave() { await auth.signOut(); router.replace("/login"); }

  if (request === undefined || auth.user?.businessId) return <StartScreen title="Opening threadflo…"
    footer={error ? <><Button variant="primary" onClick={() => void check()}>Try again</Button><Button onClick={() => void leave()}>Log out</Button></> : null}>
    {error ? <p className="tf-start-error" role="alert">{error}</p> : null}
  </StartScreen>;

  if (request && !own) {
    const who = request.inviterName || "the owner", first = who.split(" ")[0];
    const waiting = request.status === "requested";
    return <StartScreen title={waiting ? `Waiting for ${request.inviterName ? first : "the owner"}` : "You were not let in"} node="3184:3371" footer={<>
      {waiting ? <Button onClick={() => { void refreshSession(); void check(); }}>Check again</Button> : <Button onClick={() => setOwn(true)}>Create your own business</Button>}
      <Button onClick={() => void leave()}>Log out</Button></>}>
      <Alert title={waiting ? `${request.inviterName || "The owner"} needs to let you in` : `${request.businessName} turned down your request`} tone={waiting ? "neutral" : "watch"}>
        {waiting ? "Your name is in Team, under More. If you are together, ask them to open it." : `If that was a mistake, ask ${who} for a new link.`}
      </Alert>
      {waiting ? <p>You can close this. Open threadflo again once you have been let in.</p> : null}
      {error ? <p className="tf-start-error" role="alert">{error}</p> : null}
    </StartScreen>;
  }

  return <MoreSurface title="Your business" onBack={() => void leave()} node="3183:3273" className="tf-your-business"
    footer={<Button variant="primary" loading={busy} disabled={business.trim().length < 2 || name.trim().length < 2 || !mobile.number.trim()} onClick={() => void create()}>{busy ? "Creating…" : "Create business"}</Button>}>
    <p className="tf-start-note">Signed in as {account?.email}.</p>
    <div className="tf-start-form">
      <label className="tf-start-field"><span>Business name</span>
        <input value={business} maxLength={150} autoComplete="organization" disabled={busy} onChange={(event) => setBusiness(event.target.value)} /><small>Shown on every document.</small></label>
      <label className="tf-start-field"><span>Your name</span>
        <input value={name} maxLength={150} autoComplete="name" disabled={busy} onChange={(event) => setName(event.target.value)} /></label>
      <MobileField value={mobile} onChange={setMobile} disabled={busy} hint="So the threadflo team can reach you. We don’t send a code." />
    </div>
    {error ? <p className="tf-start-error" role="alert">{error}</p> : null}
    <p className="tf-start-note">By creating a business you agree to the <a href="/legal/terms" target="_blank" rel="noopener">Terms</a> and the <a href="/legal/privacy" target="_blank" rel="noopener">Privacy Policy</a>.</p>
    <p className="tf-start-note">Were you added to a business? Open the link you were sent instead.</p>
  </MoreSurface>;
}
