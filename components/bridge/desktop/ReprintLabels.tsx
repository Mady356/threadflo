import { useEffect, useState } from "react";
import type { DesktopAdapter, LabelPage, PrintJob } from "./adapter";
import { BridgeAction, BridgeRow, ScreenTitle } from "./Chrome";

export function ReprintLabels({
  job,
  adapter,
  busy,
  back,
  submit,
}: {
  job: PrintJob;
  adapter: DesktopAdapter;
  busy: boolean;
  back: () => void;
  submit: (selection: string) => void;
}) {
  const [offset, setOffset] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [page, setPage] = useState<LabelPage | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [error, setError] = useState("");
  const token = job.reviewToken!;
  const originalTitle =
    job.subtitle?.replace(/^Barcode labels · (?=.)/i, "") || job.title;
  useEffect(() => {
    let active = true;
    setPage(null);
    setError("");
    adapter.printLabelPage!(job.id, token, String(offset))
      .then((result) => {
        if (active) setPage(result);
      })
      .catch((e) => {
        if (active)
          setError(
            e instanceof Error
              ? e.message
              : "Could not read the original labels.",
          );
      });
    return () => {
      active = false;
    };
  }, [job.id, token, offset, attempt, adapter]);
  function toggle(index: number) {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  }
  function reprint() {
    if (!page || !selected.size || busy) return;
    // Bit positions identify physical labels within the immutable original batch,
    // including repeated copies. The server resolves the fields and layout.
    const mask = new Uint8Array(Math.ceil(page.total / 8));
    for (const index of selected) mask[index >> 3] |= 1 << (index % 8);
    submit(
      Array.from(mask, (byte) => byte.toString(16).padStart(2, "0")).join(""),
    );
  }
  return (
    <>
      <ScreenTitle title="Reprint labels" back={busy ? undefined : back} />
      <h2>
        {originalTitle}
        {job.progress && ` · ${job.progress.total} original labels`}
      </h2>
      <p className="bd-muted">
        Only reprint labels that are missing or damaged.
      </p>
      {error ? (
        <p role="alert">
          {error}{" "}
          <BridgeAction
            disabled={busy}
            onClick={() => setAttempt((n) => n + 1)}
          >
            Try again
          </BridgeAction>
        </p>
      ) : !page ? (
        <p role="status">Reading original labels…</p>
      ) : (
        <div className="bd-original-labels" aria-label="Original labels">
          {page.labels.map((label) => (
            <BridgeRow
              key={label.index}
              title={label.barcode || "No original barcode"}
              detail={label.detail}
              status={selected.has(label.index) ? "Selected" : "Not selected"}
              pressed={selected.has(label.index)}
              disabled={busy || !label.barcode}
              onClick={() => toggle(label.index)}
            />
          ))}
        </div>
      )}
      {page && (offset > 0 || page.next !== null) && (
        <div className="bd-actions">
          {offset > 0 && (
            <BridgeAction
              disabled={busy}
              onClick={() => setOffset(Math.max(0, offset - 40))}
            >
              Previous labels
            </BridgeAction>
          )}
          {page.next !== null && (
            <BridgeAction disabled={busy} onClick={() => setOffset(page.next!)}>
              Next labels
            </BridgeAction>
          )}
        </div>
      )}
      <p className="bd-warning">
        Reprinted labels retain their original barcodes.
      </p>
      <div className="bd-actions">
        <BridgeAction
          role="primary"
          disabled={busy || !selected.size || !page}
          onClick={reprint}
        >
          Reprint {selected.size} {selected.size === 1 ? "label" : "labels"}
        </BridgeAction>
        <BridgeAction className="bd-outlined" disabled={busy} onClick={back}>
          Cancel
        </BridgeAction>
      </div>
    </>
  );
}
