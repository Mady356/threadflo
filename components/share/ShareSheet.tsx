"use client";

import type { ReactNode } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy, Download, Share2 } from "lucide-react";
import { Sheet, Button, type ActionVariant } from "@/components/threadflo/ui";
import { copyText, downloadFiles, handOff, isLikelyMobile, shareSupport, whatsappTextUrl, SHARE_LIMIT_BYTES } from "@/lib/share/native";
import { startingAssets, startingIds } from "@/lib/share/selection";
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
  maxAssets?: number;
  previewFiles?: boolean;
  /** Build the content. Files must already be authorised server-side (see /api/share/*). */
  prepare: (selection: ShareSelection, signal: AbortSignal) => Promise<PreparedShare>;
};

type Phase =
  | { k: "idle" }
  | { k: "preparing" }
  | { k: "ready"; payload: PreparedShare; key: string; adapter: ShareAdapter }
  | { k: "error"; message: string };

const keyOf = (s: ShareSelection) => `${s.optionId}|${s.assetIds.join(",")}`;

export async function recordShareAudit(request: ShareAdapter["request"], intent: ShareIntent, body: Record<string, unknown>) {
  const res = await fetch("/api/share/authorize", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...request, intent, ...body }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || "Sharing isn't allowed for this record.");
}

export function ShareSheet({ adapter, controls, onClose, onDone }: { adapter: ShareAdapter; controls?: ReactNode; onClose: () => void; onDone?: (message: string) => void }) {
  const initialIds = startingIds(adapter.options);
  const [optionIds, setOptionIds] = useState<string[]>(initialIds);
  const optionId = optionIds[0] || "";
  const option = adapter.options.find((o) => o.id === optionId);
  const selectedOptions = useMemo(() => adapter.options.filter((o) => optionIds.includes(o.id) && !o.unavailable), [adapter, optionIds]);
  const [assetIds, setAssetIds] = useState<string[]>(() => startingAssets(adapter.options, initialIds));
  const [message, setMessage] = useState("");
  const [phase, setPhase] = useState<Phase>({ k: "idle" });
  const [note, setNote] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const handingOff = useRef(false);
  const selection = useMemo(() => ({ optionId: optionIds.join(","), assetIds, message }), [optionIds, assetIds, message]);
  const mobile = isLikelyMobile();

  const choose = (o: ShareOption) => {
    const removing = optionIds.includes(o.id);
    setOptionIds((ids) => removing ? ids.filter((id) => id !== o.id) : [...ids, o.id]);
    const added = (o.defaultAssets === "all" ? o.assets || [] : (o.assets || []).slice(0, 1)).map((a) => a.id);
    setAssetIds((ids) => removing ? ids.filter((id) => !o.assets?.some((a) => a.id === id)) : Array.from(new Set([...ids, ...added])));
    setNote(null);
  };

  // Prepare as soon as the choice is made, so the final Share tap can hand off
  // immediately (browsers drop the tap's permission if we await work after it).
  const prepare = useCallback(async () => {
    abort.current?.abort();
    if (!selectedOptions.length || selectedOptions.some((o) => o.assets && !o.assets.some((a) => assetIds.includes(a.id)))) { setPhase({ k: "idle" }); return; }
    const ctrl = new AbortController();
    abort.current = ctrl;
    setPhase({ k: "preparing" });
    try {
      if (adapter.maxAssets && assetIds.length > adapter.maxAssets) throw Error(`Choose up to ${adapter.maxAssets} files at a time.`);
      const parts = [];
      for (const choice of selectedOptions) {
        if (ctrl.signal.aborted) return;
        const selectedAssets = assetIds.filter((id) => choice.assets?.some((a) => a.id === id));
        await recordShareAudit({ ...adapter.request, sourceId: choice.sourceId || adapter.request.sourceId }, choice.intent, { phase: "prepared", format: choice.kind, files: choice.kind === "file" ? Math.max(1, selectedAssets.length) : 0 });
        parts.push(await adapter.prepare({ optionId: choice.id, assetIds: selectedAssets, message: "" }, ctrl.signal));
      }
      const files = parts.flatMap((p) => p.files);
      if (files.reduce((sum, file) => sum + file.size, 0) > SHARE_LIMIT_BYTES) throw Error("Choose fewer files to share in one bundle, or share each group separately.");
      const payload = {title:adapter.title, files, text:parts.map((p)=>p.text).filter(Boolean).join("\n\n"), url:parts.find((p)=>p.url)?.url, format:parts.map((p)=>p.format).join("+")};
      if (!ctrl.signal.aborted) setPhase({ k: "ready", payload, adapter, key: keyOf({ optionId: optionIds.join(","), assetIds, message: "" }) });
    } catch (e) {
      if (!ctrl.signal.aborted) setPhase({ k: "error", message: (e as Error).message || "Couldn't prepare this. Try again." });
    }
  }, [adapter, selectedOptions, optionIds, assetIds]);

  useEffect(() => {
    void prepare();
    return () => abort.current?.abort();
  }, [prepare]);

  const ready = phase.k === "ready" && phase.adapter === adapter && phase.key === keyOf(selection) ? phase.payload : null;
  const withMessage = ready ? { ...ready, text: [message.trim(), ready.text].filter(Boolean).join("\n\n") || undefined } : null;
  const support = withMessage ? shareSupport(withMessage) : null;
  const canNative = Boolean(withMessage && support && (withMessage.files.length ? support.files : support.text));

  const finish = (text: string) => {
    onDone?.(text);
    onClose();
  };

  // Synchronous from the tap: no awaits before navigator.share.
  const share = () => {
    if (!withMessage || !option || handingOff.current) return;
    handingOff.current = true;
    void handOff(withMessage, { withText: true }).then((outcome) => {
      for (const choice of selectedOptions) void recordShareAudit({ ...adapter.request, sourceId: choice.sourceId || adapter.request.sourceId }, choice.intent, { phase: outcome.status === "failed" ? "failed" : "handoff", format: withMessage.format, files: choice.assets?.filter(asset => assetIds.includes(asset.id)).length ?? (choice.kind === "file" ? withMessage.files.length : 0), outcome: outcome.status }).catch(() => undefined);
      if (outcome.status === "shared") {
        // Text that couldn't travel with the files is still one tap away.
        if (withMessage.files.length && withMessage.text && !support?.filesWithText) setNote("Files handed to your share options. The message didn't go with them on this device: copy it or open WhatsApp with it below.");
        else finish("Share sheet opened. Threadflo can't see whether it was sent.");
      } else if (outcome.status === "cancelled") setNote(null);
      else setNote(outcome.reason);
    }).finally(() => { handingOff.current = false; });
  };

  const download = () => {
    if (!withMessage?.files.length || !option) return;
    downloadFiles(withMessage.files);
    for (const choice of selectedOptions) void recordShareAudit({ ...adapter.request, sourceId: choice.sourceId || adapter.request.sourceId }, choice.intent, { phase: "handoff", format: withMessage.format, files: choice.assets?.filter(asset => assetIds.includes(asset.id)).length ?? (choice.kind === "file" ? withMessage.files.length : 0), outcome: "downloaded" }).catch(() => undefined);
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
        <div className="sh-options" role="group" aria-label="What to share">
          {(adapter.options.some((o) => o.group)
            ? (["Documents", "Product photos", "Videos"] as const).map((group) => ({ group, rows: adapter.options.filter((o) => (o.group || "Documents") === group) })).filter((g) => g.rows.length)
            : [{ group: "", rows: adapter.options }]
          ).map(({ group, rows }) => (
            <div key={group || "all"}>
              {group ? <p className="tf-cap">{group}</p> : null}
              {rows.map((o) => (
                <button key={o.id} type="button" role="checkbox" aria-checked={optionIds.includes(o.id)} disabled={Boolean(o.unavailable)} className="sh-option" onClick={() => choose(o)}>
                  <span className="sh-checkbox" aria-hidden="true">{optionIds.includes(o.id) ? <Check size={16} /> : null}</span>
                  <span className="tf-grow">
                    <span className="tf-name" style={{ display: "block" }}>{o.label}</span>
                    <span className="tf-meta" style={{ display: "block" }}>{o.unavailable || o.detail}</span>
                  </span>
                </button>
              ))}
            </div>
          ))}
        </div>
      ) : adapter.options[0] ? <p className="tf-sub">{adapter.options[0].label} · {adapter.options[0].unavailable || adapter.options[0].detail}</p> : null}

      {selectedOptions.some((o) => o.assets?.length) ? (
        <div className="sh-assets" aria-label="Choose photos">
          {selectedOptions.flatMap((o) => o.assets || []).map((a) => {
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

      {controls}

      <label className="sh-message">
        <span className="tf-cap">Message (optional)</span>
        <textarea className="tf-textarea" rows={2} maxLength={600} value={message} placeholder="e.g. Please check the delivery charge on page 2." onChange={(e) => setMessage(e.target.value)} />
      </label>

      <p className="sh-status" role="status" aria-live="polite">
        {phase.k === "preparing" || (phase.k === "ready" && !ready) ? "Preparing…"
          : phase.k === "error" ? phase.message
          : !selectedOptions.length ? "Choose what to share."
          : selectedOptions.some((o) => o.assets && !o.assets.some((a) => assetIds.includes(a.id))) ? "Choose at least one photo in each selected group."
          : ready ? `${ready.files.length ? `${ready.files.length} file${ready.files.length === 1 ? "" : "s"} ready${sizeMb >= 0.1 ? ` · ${sizeMb.toFixed(1)} MB` : ""}` : "Ready"}${option?.kind === "file" ? " · a copy leaves Threadflo and can be forwarded" : option?.kind === "link" ? " · opens only for people with access in Threadflo" : ""}`
          : ""}
      </p>
      {note ? <p className="tf-field-error sh-note">{note}</p> : null}

      {adapter.previewFiles && ready?.files.length ? <PreparedFiles files={ready.files} canNative={canNative} /> : null}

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
          {textToSend ? <button type="button" className="tf-link" onClick={() => void copy(textToSend, "Message")}><Copy size={16} />Copy message</button> : null}
          {textToSend ? (
            // Text only: WhatsApp opens with the words; files are never attached this way.
            <a className="tf-link" href={whatsappTextUrl(textToSend)} target="_blank" rel="noreferrer">WhatsApp text only</a>
          ) : null}
        </div>
      ) : null}
      {!mobile && withMessage?.files.length && !canNative ? <p className="tf-cap">This browser can&apos;t hand files to WhatsApp. Download, then attach in WhatsApp, or share from your phone.</p> : null}
      {withMessage?.files.length ? <p className="tf-cap">WhatsApp text links don&apos;t attach files. If your device rejects a mixed bundle, share one group at a time or download and attach the files.</p> : null}
    </Sheet>
  );
}

/** One consistent Share control for record headers. */
export function ShareButton({ adapter, label = "Share", className = "", onDone, variant, children }: { adapter: () => ShareAdapter | null; label?: string; className?: string; onDone?: (message: string) => void; variant?: ActionVariant; children?: ReactNode }) {
  const [open, setOpen] = useState<ShareAdapter | null>(null);
  return (
    <>
      {variant ? <Button variant={variant} className={className} aria-label={label} onClick={() => setOpen(adapter())}>{children || label}</Button> : <button type="button" className={`sh-button ${className}`} aria-label={label} onClick={() => setOpen(adapter())}>
        {children || <><Share2 size={18} /><span>{label}</span></>}
      </button>}
      {open ? <ShareSheet adapter={open} onClose={() => setOpen(null)} onDone={onDone} /> : null}
    </>
  );
}

function PreparedFiles({ files, canNative }: { files: File[]; canNative: boolean }) {
  const [links, setLinks] = useState<string[]>([]);
  useEffect(() => {
    const urls = files.map(file => URL.createObjectURL(file));
    setLinks(urls);
    return () => urls.forEach(url => URL.revokeObjectURL(url));
  }, [files]);
  return <details className="sh-preview"><summary>Review prepared files</summary>
    <div className="sh-assets">{files.map((file, index) => links[index] && <div key={file.name}>
      {file.type.startsWith("image/") && <img src={links[index]} alt={file.name} />}
      {!canNative && <a download={file.name} href={links[index]}>Download {index + 1}</a>}
    </div>)}</div>
  </details>;
}
