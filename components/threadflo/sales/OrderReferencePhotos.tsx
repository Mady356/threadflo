"use client";
import { useRef, useState } from "react";
import { Button, Photo } from "../ui";
export const orderReferenceUrl = (
  entity: string,
  order: string,
  line: string,
  asset: string,
) =>
  `/api/sales/order-media?${new URLSearchParams({ entity, order, line, asset })}`;
/** Original upload only. Does not start any model, generate a Product, or turn
 * the reference into the actual sourced/manufactured article. */
export function OrderReferencePhotos({
  entity,
  order,
  line,
  assets,
  onChange,
  disabled,
  onBusyChange,
  label = "Add reference photo",
  compact = false,
  detail,
}: {
  entity: string;
  order: string;
  line: string;
  assets: string[];
  onChange: (assets: string[]) => void;
  disabled?: boolean;
  onBusyChange?: (busy: boolean) => void;
  label?: string;
  compact?: boolean;
  detail?: string;
}) {
  const input = useRef<HTMLInputElement>(null),
    retained = useRef<File | null>(null),
    uploadId = useRef(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function upload(file: File) {
    if (busy) return;
    if (retained.current && retained.current !== file) uploadId.current = "";
    retained.current = file;
    if (!uploadId.current) uploadId.current = crypto.randomUUID();
    setBusy(true);
    onBusyChange?.(true);
    setError("");
    try {
      const { uploadSalesReference } =
        await import("@/lib/threadflo/sales-reference-upload");
      const saved = await uploadSalesReference(file, {
        entity,
        order,
        line,
        asset: uploadId.current,
      });
      onChange([...assets, saved]);
      retained.current = null;
      uploadId.current = "";
    } catch (e) {
      setError(
        (e as Error).message || "Photo not saved. Keep the original and retry.",
      );
    } finally {
      setBusy(false);
      onBusyChange?.(false);
    }
  }
  return (
    <div className={`sales-v2-reference-photos${compact ? " compact" : ""}`}>
      <div>
        {assets.map((id) => (
          <a
            key={id}
            href={orderReferenceUrl(entity, order, line, id)}
            target="_blank"
            rel="noreferrer"
            aria-label="Open original reference photo"
          >
            <Photo src={orderReferenceUrl(entity, order, line, id)} />
          </a>
        ))}
      </div>
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        hidden
        disabled={disabled || busy || assets.length >= 8}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void upload(file);
          e.target.value = "";
        }}
      />
      <Button
        variant="navigation"
        disabled={disabled || busy || assets.length >= 8}
        onClick={() => input.current?.click()}
      >
        {busy ? "Saving original photo…" : detail ? <><span>{label}<small>{detail}</small></span><span aria-hidden="true">›</span></> : label}
      </Button>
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
        </div>
      ) : null}
      {!compact ? (
        <small>
          Reference only · no photo analysis is started. Saved originals remain
          in revision history.
        </small>
      ) : null}
    </div>
  );
}
