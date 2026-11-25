"use client";
import { useEffect, useRef, useState } from "react";
import { Button } from "../ui";

type Upload = { id: string; file: File; scope: string };
/** Browser-only recovery store. Original bytes/UUID survive a lost upload reply;
 * retries reuse that UUID and never create a second instruction attachment. */
async function uploads<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const opening = indexedDB.open("threadflo-production-plan-media-v1", 1);
    opening.onupgradeneeded = () =>
      opening.result.createObjectStore("uploads", { keyPath: "id" });
    opening.onerror = () =>
      reject(Error("Device reference recovery is unavailable."));
    opening.onsuccess = () => {
      const db = opening.result,
        tx = db.transaction("uploads", mode),
        request = action(tx.objectStore("uploads"));
      let result: T;
      request.onsuccess = () => {
        result = request.result;
      };
      tx.oncomplete = () => {
        db.close();
        resolve(result);
      };
      tx.onerror = () => {
        db.close();
        reject(
          Error("Could not retain the original reference on this device."),
        );
      };
    };
  });
}
export async function hasPendingPlanMedia(
  user: string,
  entity: string,
  order: string,
) {
  const rows = await uploads("readonly", (store) => store.getAll());
  return (rows as Upload[]).some((row) =>
    row.scope.startsWith(`${user}:${entity}:${order}:`),
  );
}
export function ProductionPlanMedia({
  entity,
  order,
  item,
  user,
  ids,
  readOnly,
  onAttach,
  transfer = false,
}: {
  entity: string;
  order: string;
  item: string;
  user: string;
  ids: string[];
  readOnly: boolean;
  onAttach: (id: string) => void;
  transfer?: boolean;
}) {
  const url = transfer
    ? `/api/production/transfers/media?${new URLSearchParams({ entity, transfer: order })}`
    : `/api/production/orders/media?${new URLSearchParams({ entity, order })}`;
  const scope = `${user}:${entity}:${order}:${item}`;
  const [pending, setPending] = useState<Upload[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const lock = useRef(false),
    current = useRef(scope);
  current.current = scope;
  useEffect(() => {
    current.current = scope;
    let active = true;
    void uploads("readonly", (store) => store.getAll())
      .then((rows) => {
        if (active)
          setPending((rows as Upload[]).filter((row) => row.scope === scope));
      })
      .catch((reason) => {
        if (active) setError(reason.message);
      });
    return () => {
      active = false;
      if (current.current === scope) current.current = "";
    };
  }, [scope]);
  async function send(upload: Upload) {
    if (lock.current || readOnly || current.current !== scope) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const form = new FormData();
      form.set("id", upload.id);
      form.set("file", upload.file);
      const response = await fetch(url, { method: "POST", body: form }),
        body = await response.json();
      if (!response.ok || body.id !== upload.id)
        throw Error(
          body.error ||
            "Reference upload is not confirmed. Retry the original file.",
        );
      if (current.current !== scope) return;
      onAttach(upload.id);
      await uploads("readwrite", (store) => store.delete(upload.id));
      setPending((rows) => rows.filter((row) => row.id !== upload.id));
    } catch (reason) {
      if (current.current === scope) setError((reason as Error).message);
    } finally {
      lock.current = false;
      if (current.current === scope) setBusy(false);
    }
  }
  async function choose(file?: File) {
    if (!file || lock.current || readOnly) return;
    if (file.size > 10 * 1024 * 1024 || file.size === 0) {
      setError("Choose a reference up to 10 MB.");
      return;
    }
    const upload = { id: crypto.randomUUID(), file, scope };
    try {
      await uploads("readwrite", (store) => store.put(upload));
      setPending((rows) => [...rows, upload]);
      await send(upload);
    } catch (reason) {
      setError((reason as Error).message);
    }
  }
  return (
    <section
      className="production-plan-media"
      aria-label="Photos, video and voice"
    >
      {ids.map((id, index) => (
        <a key={id} href={`${url}&id=${id}`} target="_blank" rel="noreferrer">
          Open private reference {index + 1}
        </a>
      ))}
      {!readOnly ? (
        <label className="tf-button production-plan-file">
          {transfer ? "Add photo" : "Add photo / video / voice"}
          <input
            aria-label="Add private Production reference"
            type="file"
            accept={
              transfer
                ? "image/jpeg,image/png,image/webp"
                : "image/jpeg,image/png,image/webp,application/pdf,video/mp4,video/quicktime,video/webm,audio/mp4,audio/x-m4a,audio/webm,audio/mpeg,audio/wav,audio/ogg"
            }
            disabled={
              busy || ids.length + pending.length >= (transfer ? 10 : 50)
            }
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              void choose(file);
            }}
          />
        </label>
      ) : null}
      {pending.map((upload) => (
        <div key={upload.id}>
          <span>
            {upload.file.name} ·{" "}
            {busy ? "Uploading privately…" : "Original retained on device"}
          </span>
          <Button disabled={busy || readOnly} onClick={() => void send(upload)}>
            Retry original reference
          </Button>
        </div>
      ))}
      {error ? <p role="alert">{error}</p> : null}
    </section>
  );
}
