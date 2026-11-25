"use client";
import { useRef, useState } from "react";
import type { SalesOrderLine } from "@/lib/threadflo/sales-order";
import {
  orderAttachmentMime,
  orderAttachmentUrl,
  type OrderAttachment,
} from "@/lib/threadflo/sales-order-attachments";
import { Button, Photo } from "../ui";
import { orderReferenceUrl } from "./OrderReferencePhotos";
/** O05 uses the existing unified Sheet; staged instructions are committed
 * only by Save instructions. Uploaded originals are immutable evidence. */
export function OrderInstructions({
  entity,
  order,
  line,
  onSave,
  onBusyChange,
}: {
  entity: string;
  order: string;
  line: SalesOrderLine;
  onSave: (line: SalesOrderLine) => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const [draft, setDraft] = useState(line),
    [expanded, setExpanded] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null),
    kind = useRef<OrderAttachment["kind"]>("photo"),
    retained = useRef<{
      file: File;
      id: string;
      kind: OrderAttachment["kind"];
    } | null>(null);
  const attachments = draft.attachments || [],
    refs = draft.referenceAssets || [],
    count = attachments.length + refs.length;
  const attachmentLabel =
    refs.length || attachments[0]?.kind === "photo"
      ? "Reference photo"
      : attachments[0]?.kind === "voice"
        ? "Voice note"
        : attachments[0]?.kind === "measurement"
          ? "Measurements"
          : attachments[0]?.kind === "video"
            ? "Video"
            : "No attachments";
  async function upload(original: NonNullable<typeof retained.current>) {
    if (busy) return;
    retained.current = original;
    setBusy(true);
    onBusyChange(true);
    setError("");
    try {
      const { uploadOrderAttachment } = await import(
        "@/lib/threadflo/sales-order-attachment-upload"
      );
      const saved = await uploadOrderAttachment(
        original.file,
        { id: original.id, kind: original.kind },
        { entity, order, line: line.id },
      );
      setDraft((d) => ({
        ...d,
        attachments: [...(d.attachments || []), saved],
      }));
      retained.current = null;
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Original not saved. Keep the original and retry.",
      );
    } finally {
      setBusy(false);
      onBusyChange(false);
    }
  }
  function select(next: OrderAttachment["kind"]) {
    kind.current = next;
    if (input.current) {
      input.current.accept = (
        next === "photo"
          ? [...orderAttachmentMime.photo, ...orderAttachmentMime.video]
          : orderAttachmentMime[next]
      ).join(",");
      input.current.click();
    }
  }
  return (
    <div className="sales-v2-instructions-body" aria-busy={busy}>
      <p className="sales-v2-instructions-caption">
        {line.name} · {line.quantity}{" "}
        {["pcs", "pc", "piece", "pieces"].includes(line.unit.toLowerCase())
          ? line.quantity === 1
            ? "piece"
            : "pieces"
          : line.unit}
      </p>
      <label className="sales-v2-instructions-field">
        What should be different?
        <textarea
          aria-label="What should be different?"
          value={draft.instructions}
          maxLength={10000}
          disabled={busy}
          onChange={(e) => setDraft({ ...draft, instructions: e.target.value })}
        />
      </label>
      <p className="sales-v2-instructions-label">Attachments</p>
      <button
        className="sales-v2-instructions-reference"
        disabled={busy || !count}
        onClick={() => setExpanded(!expanded)}
        aria-expanded={expanded}
        aria-label="Review instruction attachments"
      >
        <span className="so-neutral-preview">REF</span>
        <span>
          <strong>
            {line.code || "Reference"} · {attachmentLabel}
          </strong>
          <small>
            {count} {count === 1 ? "attachment" : "attachments"}
          </small>
        </span>
      </button>
      {expanded ? (
        <div className="sales-v2-instruction-originals">
          {refs.map((id) => (
            <a
              key={id}
              href={orderReferenceUrl(entity, order, line.id, id)}
              target="_blank"
              rel="noreferrer"
            >
              <Photo src={orderReferenceUrl(entity, order, line.id, id)} />
              Open original reference photo
            </a>
          ))}
          {attachments.map((a) => (
            <div key={a.id}>
              {a.kind === "voice" ? (
                <audio
                  controls
                  preload="none"
                  src={orderAttachmentUrl(entity, order, line.id, a.id)}
                  aria-label={a.name}
                />
              ) : a.kind === "video" ? (
                <video
                  controls
                  preload="metadata"
                  src={orderAttachmentUrl(entity, order, line.id, a.id)}
                  aria-label={a.name}
                />
              ) : null}
              <a
                href={orderAttachmentUrl(entity, order, line.id, a.id)}
                target="_blank"
                rel="noreferrer"
              >
                {a.name} · {a.kind}
              </a>
              <Button
                variant="navigation"
                disabled={busy}
                onClick={() =>
                  setDraft({
                    ...draft,
                    attachments: attachments.filter((item) => item.id !== a.id),
                  })
                }
              >
                Remove from this revision
              </Button>
            </div>
          ))}
        </div>
      ) : null}
      <div
        className="sales-v2-instructions-add"
        role="group"
        aria-label="Add instruction attachment"
      >
        <Button
          variant="navigation"
          disabled={
            busy || attachments.length >= 16 || Boolean(retained.current)
          }
          onClick={() => select("photo")}
        >
          ＋ Photo
        </Button>
        <Button
          variant="navigation"
          disabled={
            busy || attachments.length >= 16 || Boolean(retained.current)
          }
          onClick={() => select("voice")}
        >
          ＋ Voice
        </Button>
        <Button
          variant="navigation"
          disabled={
            busy || attachments.length >= 16 || Boolean(retained.current)
          }
          onClick={() => select("measurement")}
        >
          ＋ Measurements
        </Button>
      </div>
      <input
        type="file"
        hidden
        ref={input}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file)
            void upload({
              file,
              id: crypto.randomUUID(),
              kind: file.type.startsWith("video/") ? "video" : kind.current,
            });
          e.target.value = "";
        }}
      />
      {busy ? <p role="status">Saving original attachment…</p> : null}
      {error ? (
        <div role="alert">
          {error}
          {retained.current ? (
            <Button
              disabled={busy}
              onClick={() => void upload(retained.current!)}
            >
              Retry retained original
            </Button>
          ) : null}
          {retained.current ? (
            <Button
              variant="navigation"
              disabled={busy}
              onClick={() => {
                retained.current = null;
                setError("");
              }}
            >
              Discard failed attachment
            </Button>
          ) : null}
        </div>
      ) : null}
      <p className="sales-v2-instructions-version">
        Changes are saved with date and version.
      </p>
      <Button
        variant="primary"
        disabled={busy || Boolean(retained.current)}
        onClick={() => onSave(draft)}
      >
        Save instructions
      </Button>
    </div>
  );
}
