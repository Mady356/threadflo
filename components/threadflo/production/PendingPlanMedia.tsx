"use client";
import { useEffect, useRef, useState } from "react";
import type { SalesOrderLine } from "@/lib/threadflo/sales-order";
import {
  orderAttachmentMime,
  validOrderAttachment,
  type OrderAttachment,
} from "@/lib/threadflo/sales-order-attachments";
import {
  readPendingPlanOriginal,
  samePlanOriginal,
  type PendingPlanOriginal,
} from "@/lib/production/pending-plan-media";
import { PlanningSourceEvidence } from "../sales/ProductionSourceEvidence";
import { Button } from "../ui";
import "./pending-plan-media.css";

/** Execution-only additions use the existing private original transport.
 * The SO is never saved here. A stored upload is staged only after local plan
 * persistence succeeds, and an ambiguous upload keeps the same UUID/hash. */
export function PendingPlanMedia({
  entity,
  user,
  order,
  revision,
  line,
  attachments,
  onChange,
  onBlockedChange,
  onBusyChange,
  onBeforeUpload,
}: {
  entity: string;
  user: string;
  order: string;
  revision: number;
  line: SalesOrderLine;
  attachments: OrderAttachment[];
  onChange: (attachments: OrderAttachment[]) => void;
  onBlockedChange: (key: string, blocked: boolean) => void;
  onBusyChange: (key: string, busy: boolean) => void;
  onBeforeUpload: () => void;
}) {
  const key = `${order}:${line.id}`,
    cache = `threadflo:pending-plan-media:v1:${user}:${entity}:${key}`;
  const [ready, setReady] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [original, setOriginal] = useState<PendingPlanOriginal | null>(null),
    [corrupt, setCorrupt] = useState(false);
  const input = useRef<HTMLInputElement>(null),
    selectedKind = useRef<OrderAttachment["kind"]>("photo"),
    file = useRef<File | null>(null),
    lock = useRef(false),
    change = useRef(onChange),
    latest = useRef(attachments);
  const recovering = useRef(false);
  recovering.current = busy || Boolean(original) || corrupt;
  change.current = onChange;
  latest.current = attachments;
  useEffect(() => {
    const controller = new AbortController();
    setReady(false);
    setError("");
    setOriginal(null);
    setCorrupt(false);
    try {
      const retained = localStorage.getItem(cache);
      if (retained)
        setOriginal(
          readPendingPlanOriginal(JSON.parse(retained), {
            entity,
            order,
            line: line.id,
            revision,
          }),
        );
    } catch (reason) {
      setCorrupt(true);
      setError(
        reason instanceof Error
          ? reason.message
          : "Original recovery unavailable. Keep this device.",
      );
      return;
    }
    void fetch(
      `/api/sales/order-attachments?${new URLSearchParams({ entity, productionDemand: "1", view: "capability" })}`,
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (response) => {
        const body = await response.json();
        if (
          !response.ok ||
          body.version !== 1 ||
          body.executionAttachmentVersion !== 1
        )
          throw Error(
            body.error ||
              "Plan attachment storage is not ready. No original has been sent.",
          );
        if (!controller.signal.aborted) setReady(true);
      })
      .catch((reason) => {
        if (!controller.signal.aborted)
          setError(
            reason instanceof Error
              ? reason.message
              : "Plan attachment storage unavailable.",
          );
      });
    return () => controller.abort();
  }, [cache, entity, order, line.id, revision]);
  useEffect(() => {
    onBlockedChange(key, busy || Boolean(original) || corrupt || !ready);
    return () => onBlockedChange(key, recovering.current);
  }, [key, busy, original, corrupt, ready, onBlockedChange]);
  async function upload(
    selected: File,
    retained: PendingPlanOriginal | null = original,
  ) {
    if (lock.current || !ready || corrupt) return;
    lock.current = true;
    onBusyChange(key, true);
    setBusy(true);
    setError("");
    try {
      onBeforeUpload();
      const attachment: OrderAttachment = {
        id: retained?.attachment.id || crypto.randomUUID(),
        kind: selected.type.startsWith("video/")
          ? "video"
          : retained?.attachment.kind || selectedKind.current,
        name: selected.name.slice(0, 160),
        mime: selected.type,
        size: selected.size,
      };
      if (!validOrderAttachment(attachment))
        throw Error(
          "Choose a supported original photo, video, voice recording or measurement image/PDF up to 25 MB.",
        );
      const sha256 = Array.from(
        new Uint8Array(
          await crypto.subtle.digest("SHA-256", await selected.arrayBuffer()),
        ),
        (b) => b.toString(16).padStart(2, "0"),
      ).join("");
      if (retained && !samePlanOriginal(retained, attachment, sha256))
        throw Error(
          "Reselect the same retained original. Its contents, type or filename do not match; no new reservation was made.",
        );
      // A mismatching re-selection must not replace the last validated File.
      // Retry may reuse only the exact original whose hash and scope survived.
      file.current = selected;
      const intent: PendingPlanOriginal = retained || {
        version: 1,
        entity,
        order,
        line: line.id,
        revision,
        attachment,
        sha256,
        status: "pending",
      };
      localStorage.setItem(cache, JSON.stringify(intent));
      setOriginal(intent);
      const { uploadOrderAttachment } = await import(
        "@/lib/threadflo/sales-order-attachment-upload"
      );
      const target = {
        entity,
        order,
        line: line.id,
        productionDemand: true as const,
        revision,
      };
      const saved = await uploadOrderAttachment(
        selected,
        { id: intent.attachment.id, kind: intent.attachment.kind },
        target,
      );
      const stored: PendingPlanOriginal = { ...intent, status: "stored" };
      localStorage.setItem(cache, JSON.stringify(stored));
      setOriginal(stored);
      stage(stored, saved);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Original result not confirmed. Retry the retained original.",
      );
    } finally {
      lock.current = false;
      onBusyChange(key, false);
      setBusy(false);
    }
  }
  function stage(intent: PendingPlanOriginal, saved = intent.attachment) {
    const next = latest.current.some((a) => a.id === saved.id)
      ? latest.current
      : [...latest.current, saved];
    if (next.length > 16)
      throw Error("Keep at most 16 execution attachments for this source.");
    // onChange persists the exact plan draft before this recovery identity clears.
    change.current(next);
    localStorage.removeItem(cache);
    setOriginal(null);
    file.current = null;
  }
  function choose(kind: OrderAttachment["kind"]) {
    selectedKind.current = kind;
    if (input.current) {
      input.current.accept = (
        kind === "photo"
          ? [...orderAttachmentMime.photo, ...orderAttachmentMime.video]
          : orderAttachmentMime[kind]
      ).join(",");
      input.current.click();
    }
  }
  return (
    <section className="pending-plan-media" aria-busy={busy}>
      <strong>{line.name}</strong>
      <p>Original customer evidence stays unchanged.</p>
      <PlanningSourceEvidence entity={entity} order={order} line={line} />
      <p>Plan execution attachments · {attachments.length} /16</p>
      {attachments.map((a) => (
        <div key={a.id}>
          <span>
            {a.name} · {a.kind}
          </span>
          <Button
            variant="navigation"
            disabled={busy || Boolean(original) || corrupt}
            onClick={() =>
              onChange(attachments.filter((value) => value.id !== a.id))
            }
          >
            Remove from this plan
          </Button>
        </div>
      ))}
      <div
        className="sales-v2-instructions-add"
        role="group"
        aria-label={`Add execution attachment for ${line.name}`}
      >
        {(
          [
            ["photo", "Photo"],
            ["voice", "Voice"],
            ["measurement", "Measurements"],
          ] as const
        ).map(([kind, label]) => (
          <Button
            key={kind}
            variant="navigation"
            disabled={
              !ready ||
              busy ||
              Boolean(original) ||
              corrupt ||
              attachments.length >= 16
            }
            onClick={() => choose(kind)}
          >
            ＋ {label}
          </Button>
        ))}
      </div>
      <input
        ref={input}
        hidden
        type="file"
        aria-label={`Original execution attachment for ${line.name}`}
        onChange={(event) => {
          const selected = event.target.files?.[0];
          event.target.value = "";
          if (selected) void upload(selected);
        }}
      />
      {busy ? <p role="status">Saving exact original…</p> : null}
      {original ? (
        <p role="status">
          {original.status === "stored"
            ? "Original saved; plan staging needs confirmation."
            : "Original upload not confirmed. Its upload identity is retained on this device."}
        </p>
      ) : null}
      {error ? <p role="alert">{error}</p> : null}
      {original && !corrupt ? (
        <Button
          disabled={busy || !ready}
          onClick={() => {
            if (original.status === "stored") {
              try {
                stage(original);
              } catch (reason) {
                setError(
                  reason instanceof Error
                    ? reason.message
                    : "Could not stage original.",
                );
              }
            } else if (file.current) void upload(file.current, original);
            else choose(original.attachment.kind);
          }}
        >
          {original.status === "stored"
            ? "Retry staging saved original"
            : file.current
              ? "Retry retained original"
              : "Reselect retained original"}
        </Button>
      ) : null}
      {!ready && !corrupt && !busy ? (
        <p>
          Close and reopen this sheet to check storage again. Nothing is
          submitted to Production.
        </p>
      ) : null}
    </section>
  );
}
