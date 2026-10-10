"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy, Download, Share2 } from "lucide-react";
import { Sheet } from "@/components/threadflo/ui";
import { copyText, downloadFiles, handOff, isLikelyMobile, shareSupport, whatsappTextUrl } from "@/lib/share/native";
import type { ShareIntent, ShareOption, SharePayload, ShareRequest } from "@/lib/share/types";
import "./share.css";

/**
 * The one Share sheet. Modules supply an adapter (what can be shared and how
 * to prepare it); this handles permission checks, preparation, the
 * user-activated native share, fallbacks and audit. It never navigates away,
 * so the record underneath keeps its state.
 */

export type ShareSelection = { optionId: string; assetIds: string[]; message: string };
export type PreparedShare = SharePayload & { format: string };

export type ShareAdapter = {
  request: Omit<ShareRequest, "intent">;
  title: string;
  subtitle?: string[];
  options: ShareOption[];
  /** Build the content. Files must already be authorised server-side (see /api/share/*). */
  prepare: (selection: ShareSelection, signal: AbortSignal) => Promise<PreparedShare>;
};

type Phase =
  | { k: "idle" }
  | { k: "preparing" }
  | { k: "ready"; payload: PreparedShare; key: string }
  | { k: "error"; message: string };

const keyOf = (s: ShareSelection) => `${s.optionId}|${s.assetIds.join(",")}`;

async function audit(request: ShareAdapter["request"], intent: ShareIntent, body: Record<string, unknown>) {
  const res = await fetch("/api/share/authorize", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...request, intent, ...body }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || "Sharing isn't allowed for this record.");
}

export function ShareSheet({ adapter, onClose, onDone }: { adapter: ShareAdapter; onClose: () => void; onDone?: (message: string) => void }) {
  const available = adapter.options.filter((o) => !o.unavailable);
  const initial = available.find((o) => o.defaultSelected) || available[0];
  const [optionId, setOptionId] = useState(initial?.id || "");
  const option = adapter.options.find((o) => o.id === optionId);
  const [assetIds, setAssetIds] = useState<string[]>(() => option?.assets?.slice(0, 1).map((a) => a.id) ?? []);
  const [message, setMessage] = useState("");
  const [phase, setPhase] = useState<Phase>({ k: "idle" });
  const [note, setNote] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const selection = useMemo(() => ({ optionId, assetIds, message }), [optionId, assetIds, message]);
  const mobile = isLikelyMobile();

  const choose = (o: ShareOption) => {
    setOptionId(o.id);
    setAssetIds(o.assets?.slice(0, 1).map((a) => a.id) ?? []);
    setNote(null);
  };

  // Prepare as soon as the choice is made, so the final Share tap can hand off
  // immediately (browsers drop the tap's permission if we await work after it).
  const prepare = useCallback(async () => {
    if (!option || option.unavailable || (option.assets && !assetIds.length)) return;
    abort.current?.abort();
    const ctrl = new AbortController();
    abort.current = ctrl;
    setPhase({ k: "preparing" });
    try {
      await audit(adapter.request, option.intent, { phase: "prepared", format: option.kind, files: option.kind === "file" ? Math.max(1, assetIds.length) : 0 });
      const payload = await adapter.prepare({ optionId: option.id, assetIds, message: "" }, ctrl.signal);
      if (!ctrl.signal.aborted) setPhase({ k: "ready", payload, key: keyOf({ optionId: option.id, assetIds, message: "" }) });
    } catch (e) {
      if (!ctrl.signal.aborted) setPhase({ k: "error", message: (e as Error).message || "Couldn't prepare this. Try again." });
    }
  }, [adapter, option, assetIds]);

  useEffect(() => {
    void prepare();
    return () => abort.current?.abort();
  }, [prepare]);

  const ready = phase.k === "ready" && phase.key === keyOf(selection) ? phase.payload : null;
  const withMessage = ready ? { ...ready, text: [message.trim(), ready.text].filter(Boolean).join("\n\n") || undefined } : null;
  const support = withMessage ? shareSupport(withMessage) : null;
  const canNative = Boolean(withMessage && support && (withMessage.files.length ? support.files : support.text));

  const finish = (text: string) => {
    onDone?.(text);
    onClose();
  };

  // Synchronous from the tap: no awaits before navigator.share.
  const share = () => {
    if (!withMessage || !option) return;
    void handOff(withMessage, { withText: true }).then((outcome) => {
      void audit(adapter.request, option.intent, { phase: outcome.status === "failed" ? "failed" : "handoff", format: withMessage.format, files: withMessage.files.length, outcome: outcome.status }).catch(() => undefined);
      if (outcome.status === "shared") {
        // Text that couldn't travel with the files is still one tap away.
        if (withMessage.files.length && withMessage.text && !support?.filesWithText) setNote("Files handed to your share options. The message didn't go with them on this device: copy it or open WhatsApp with it below.");
        else finish("Sharing options opened");
      } else if (outcome.status === "cancelled") setNote(null);
      else setNote(outcome.reason);
    });
  };

  const download = () => {
    if (!withMessage?.files.length || !option) return;
    downloadFiles(withMessage.files);
    void audit(adapter.request, option.intent, { phase: "handoff", format: withMessage.format, files: withMessage.files.length, outcome: "downloaded" }).catch(() => undefined);
    setNote(`${withMessage.files.length === 1 ? "Download" : `${withMessage.files.length} downloads`} started.`);
  };

  const copy = async (text: string, label: string) => {
    setNote((await copyText(text)) ? `${label} copied.` : "Couldn't copy. Select and copy it instead.");
  };

  const textToSend = withMessage ? [withMessage.text, withMessage.url].filter(Boolean).join("\n") : "";
  const sizeMb = withMessage ? withMessage.files.reduce((n, f) => n + f.size, 0) / 1024 / 1024 : 0;

  return (
    <Sheet title={adapter.title} onClose={() => { abort.current?.abort(); onClose(); }}>
      {adapter.subtitle?.length ? <div className="sh-subtitle">{adapter.subtitle.map((s) => <span key={s}>{s}</span>)}</div> : null}
      {adapter.options.length > 1 ? (
        <div className="sh-options" role="radiogroup" aria-label="What to share">
          {adapter.options.map((o) => (
            <button key={o.id} type="button" role="radio" aria-checked={o.id === optionId} disabled={Boolean(o.unavailable)} className="sh-option" onClick={() => choose(o)}>
              <span className="tf-radio" aria-hidden="true" />
              <span className="tf-grow">
                <span className="tf-name" style={{ display: "block" }}>{o.label}</span>
                <span className="tf-meta" style={{ display: "block" }}>{o.unavailable || o.detail}</span>
              </span>
            </button>
          ))}
        </div>
      ) : option ? <p className="tf-sub">{option.label}{option.detail ? ` · ${option.detail}` : ""}</p> : null}

      {option?.assets?.length ? (
        <div className="sh-assets" aria-label="Choose photos">
          {option.assets.map((a) => {
            const on = assetIds.includes(a.id);
            return (
              <button key={a.id} type="button" aria-pressed={on} aria-label={a.label} className="sh-asset" onClick={() => setAssetIds((ids) => (on ? ids.filter((x) => x !== a.id) : [...ids, a.id]))}>
                {a.thumbnail ? <img src={a.thumbnail} alt="" loading="lazy" /> : <span>{a.label}</span>}
                {on ? <span className="sh-check"><Check size={14} /></span> : null}
              </button>
            );
          })}
        </div>
      ) : null}

      <label className="sh-message">
        <span className="tf-cap">Message (optional)</span>
        <textarea className="tf-textarea" rows={2} maxLength={600} value={message} placeholder="e.g. Please check the delivery charge on page 2." onChange={(e) => setMessage(e.target.value)} />
      </label>

      <p className="sh-status" role="status" aria-live="polite">
        {phase.k === "preparing" || (phase.k === "ready" && !ready) ? "Preparing…"
          : phase.k === "error" ? phase.message
          : option?.assets && !assetIds.length ? "Choose at least one photo."
          : ready ? `${ready.files.length ? `${ready.files.length} file${ready.files.length === 1 ? "" : "s"} ready${sizeMb >= 0.1 ? ` · ${sizeMb.toFixed(1)} MB` : ""}` : "Ready"}${option?.kind === "file" ? " · a copy leaves Threadflo and can be forwarded" : option?.kind === "link" ? " · opens only for people with access in Threadflo" : ""}`
          : ""}
      </p>
      {note ? <p className="tf-field-error sh-note">{note}</p> : null}

      {phase.k === "error" ? (
        <button type="button" className="tf-button tf-primary" onClick={() => void prepare()}>Try again</button>
      ) : !ready ? (
        <button type="button" className="tf-button tf-primary" disabled><Share2 />Share</button>
      ) : canNative ? (
        <button type="button" className="tf-button tf-primary" disabled={!ready} onClick={share}><Share2 />Share</button>
      ) : withMessage?.files.length ? (
        <button type="button" className="tf-button tf-primary" disabled={!ready} onClick={download}><Download />{withMessage.files.length > 1 ? "Download files" : "Download"}</button>
      ) : (
        <button type="button" className="tf-button tf-primary" disabled={!ready || !textToSend} onClick={() => void copy(textToSend, withMessage?.url && !withMessage.text ? "Link" : "Text")}><Copy />Copy</button>
      )}

      {ready ? (
        <div className="sh-secondary">
          {canNative && withMessage?.files.length ? <button type="button" className="tf-link" onClick={download}><Download size={16} />Download</button> : null}
          {withMessage?.url ? <button type="button" className="tf-link" onClick={() => void copy(withMessage.url!, "Link")}><Copy size={16} />Copy link</button> : null}
          {textToSend && (!withMessage?.files.length || message.trim()) ? (
            // Text only: WhatsApp opens with the words; files are never attached this way.
            <a className="tf-link" href={whatsappTextUrl(withMessage?.files.length ? message.trim() : textToSend)} target="_blank" rel="noreferrer">WhatsApp {withMessage?.files.length ? "message" : "text"}</a>
          ) : null}
        </div>
      ) : null}
      {!mobile && withMessage?.files.length && !canNative ? <p className="tf-cap">This browser can&apos;t hand files to WhatsApp. Download, then attach in WhatsApp, or share from your phone.</p> : null}
    </Sheet>
  );
}

/** One consistent Share control for record headers. */
export function ShareButton({ adapter, label = "Share", className = "", onDone }: { adapter: () => ShareAdapter | null; label?: string; className?: string; onDone?: (message: string) => void }) {
  const [open, setOpen] = useState<ShareAdapter | null>(null);
  return (
    <>
      <button type="button" className={`sh-button ${className}`} aria-label={label} onClick={() => setOpen(adapter())}>
        <Share2 size={18} />
        <span>{label}</span>
      </button>
      {open ? <ShareSheet adapter={open} onClose={() => setOpen(null)} onDone={onDone} /> : null}
    </>
  );
}
