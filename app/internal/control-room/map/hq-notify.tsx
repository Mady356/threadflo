"use client";

import { useEffect, useState } from "react";
import { Bell } from "lucide-react";
import { errorText, notifyState, notifyText, waitingTitle, type PushDevice, type PushView } from "@/lib/living-map/hq-work";
import { command, Tag, type Queue } from "./hq-work";
import base from "./overview.module.css";
import styles from "./hq-work.module.css";

// The HQ's own worker, for HQ pages only. The merchant app's worker is a different file with a different job.
const worker = "/hq-sw.js";
const scope = "/internal/control-room/";

const bytes = (value: string) => Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/")), letter => letter.charCodeAt(0));
async function sha256(text: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}
const supported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const subscription = async () => (await navigator.serviceWorker.getRegistration(scope))?.pushManager.getSubscription() ?? null;
/** A subscription made for another key pair cannot be used: the push service refuses it. */
function madeFor(current: PushSubscription, publicKey: string) {
  // Older browsers do not say which key a subscription was made for. It is then made again.
  const key = current.options?.applicationServerKey;
  return Boolean(key) && btoa(String.fromCharCode(...new Uint8Array(key!))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") === publicKey;
}
async function active(registration: ServiceWorkerRegistration) {
  const pending = registration.installing ?? registration.waiting;
  if (registration.active || !pending) return;
  await new Promise<void>(resolve => {
    const timer = window.setTimeout(resolve, 10_000);
    pending.addEventListener("statechange", () => { if (pending.state === "activated") { window.clearTimeout(timer); resolve(); } });
  });
}

/**
 * "Notify me on this device" in the Today and Work rails. A founder turns it on for the browser in front of them:
 * a laptop, or a phone once HQ is on its Home Screen. HQ then tells that device when a plan needs approval, when an
 * approved plan waits on a Mac, when a job finishes and when an agent runs out of tokens. Only the job's title is sent.
 */
export function NotifyCard({ queue }: { queue: Queue }) {
  const reported = queue.status === "ready" ? queue.data?.notifications ?? null : null;
  const [saved, setSaved] = useState<PushView | null>(null);
  const [device, setDevice] = useState<(PushDevice & { endpoint: string | null }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "warn"; text: string } | null>(null);
  const server = saved ?? reported;

  async function look() {
    if (!supported()) return setDevice({ supported: false, permission: "default", hash: null, endpoint: null });
    const current = await subscription().catch(() => null);
    setDevice({ supported: true, permission: Notification.permission, endpoint: current?.endpoint ?? null,
      hash: current ? await sha256(current.endpoint) : null });
  }
  useEffect(() => { void look(); }, []);
  // The latest answer from HQ wins over what a button press returned earlier.
  useEffect(() => { setSaved(null); }, [reported]);

  const send = async (body: Record<string, unknown>) => {
    const result = await command(body);
    const next = result.ok ? result.value.notifications as PushView | undefined : undefined;
    // The page's own copy follows, so the card is right wherever it is shown next.
    if (next && Array.isArray(next.devices)) { setSaved(next); queue.reload(); }
    return result;
  };

  async function enable() {
    if (!server?.publicKey) return;
    setBusy(true); setMessage(null);
    try {
      // The browser's own question. It only appears after this click.
      if (await Notification.requestPermission() !== "granted") return;
      const registration = await navigator.serviceWorker.register(worker, { scope, updateViaCache: "none" });
      await active(registration);
      let current = await registration.pushManager.getSubscription();
      if (current && !madeFor(current, server.publicKey)) { await current.unsubscribe(); current = null; }
      current ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(server.publicKey) });
      const keys = current.toJSON().keys ?? {};
      const result = await send({ action: "push_subscribe", subscription: { endpoint: current.endpoint, p256dh: keys.p256dh, auth: keys.auth } });
      if (!result.ok) {
        // HQ did not keep it, so this browser must not think it is on.
        await current.unsubscribe().catch(() => undefined);
        setMessage({ tone: "warn", text: errorText(result.error) });
      } else setMessage({ tone: "ok", text: "On. Send a test to see it arrive." });
    } catch {
      setMessage({ tone: "warn", text: "This browser did not turn notifications on. Nothing was changed." });
    } finally {
      await look();
      setBusy(false);
    }
  }

  async function disable() {
    setBusy(true); setMessage(null);
    try {
      const current = await subscription();
      if (current) {
        const result = await send({ action: "push_unsubscribe", endpoint: current.endpoint });
        if (!result.ok && result.error !== "push_unstored") return setMessage({ tone: "warn", text: errorText(result.error) });
        await current.unsubscribe();
      }
      setMessage({ tone: "ok", text: "Off on this device." });
    } catch {
      setMessage({ tone: "warn", text: "This browser did not turn notifications off. Try again." });
    } finally {
      await look();
      setBusy(false);
    }
  }

  async function test() {
    if (!device?.endpoint) return;
    setBusy(true); setMessage(null);
    const result = await command({ action: "push_test", endpoint: device.endpoint });
    setBusy(false);
    setMessage(!result.ok ? { tone: "warn", text: errorText(result.error) }
      : result.value.sent === true ? { tone: "ok", text: "Sent. It should appear on this device in a moment." }
        : { tone: "warn", text: result.value.gone === true ? "This device's subscription has expired. Turn notifications on again."
          : "The browser's notification service did not accept it. Try again in a moment." });
    if (result.ok && result.value.gone === true) { await (await subscription())?.unsubscribe().catch(() => undefined); await look(); }
  }

  const state = server && device ? notifyState(server, device) : null;

  if (!state) return null;
  return <section className={`${base.card} ${styles.hq}`} aria-label="Notifications" data-notify={state}>
    <h2>Notifications</h2>
    <p><Tag tone={state === "on" ? "ok" : state === "off" ? "neutral" : "warn"}>{state === "on" ? "On" : state === "off" ? "Off" : "Not available"}</Tag> {notifyText[state]}</p>
    {(state === "off" || state === "on") && <div className={styles.actions}>
      {state === "off" ? <button type="button" className={styles.btn} data-primary disabled={busy} onClick={() => void enable()}>
        <Bell size={16} aria-hidden="true" />Notify me on this device</button> : <>
        <button type="button" className={styles.btn} disabled={busy} onClick={() => void test()}>Send a test</button>
        <button type="button" className={styles.btn} disabled={busy} onClick={() => void disable()}>Turn off</button>
      </>}
    </div>}
    {message && <p className={styles.notice} data-tone={message.tone} role="status">{message.text}</p>}
    <small>HQ tells this device when a plan needs approval, when an approved plan waits on a Mac, when a job finishes and when an agent
      runs out of tokens. Only the job’s title is sent. Each Mac also shows its own notifications.</small>
  </section>;
}

/**
 * The number of jobs waiting for a person, kept in the tab title and on the installed app's icon. It needs no
 * permission and no setup, so it works when notifications are off.
 */
export function useWaitingBadge(count: number) {
  useEffect(() => {
    document.title = waitingTitle(document.title, count);
    const badge = navigator as Navigator & { setAppBadge?: (count: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
    void (count > 0 ? badge.setAppBadge?.(count) : badge.clearAppBadge?.())?.catch(() => undefined);
    return () => { document.title = waitingTitle(document.title, 0); };
  }, [count]);
}
