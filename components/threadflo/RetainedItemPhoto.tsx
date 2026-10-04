"use client";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/lib/auth";
import { useOSStore } from "@/lib/os-store";
import { purchasePhotos } from "@/lib/threadflo/purchase-photo-outbox";
import { uploadProductPhoto } from "@/lib/passport/photo-upload";
import { PhotoAnalysisState } from "./purchase-entry/PhotoAnalysisState";
import { ClothingEnrichment } from "@/components/vision/ClothingEnrichment";
import type { CaptureTarget } from "@/lib/server/smart-capture";

/** Resume the exact photo saved with an item, including after navigation/reload. */
export function RetainedItemPhoto({
  itemId,
  notes,
}: {
  itemId: string;
  notes?: string | null;
}) {
  const store = useOSStore(),
    auth = useAuth(),
    latest = useRef(store);
  latest.current = store;
  let meta: Record<string, string> = {};
  try {
    meta = JSON.parse(notes || "{}");
  } catch {}
  const { photoUploadId, photoScope, clothingProfileId } = meta;
  const [preview, setPreview] = useState(""),
    [state, setState] = useState(""),
    [attempt, setAttempt] = useState(0);
  const [target, setTarget] = useState<CaptureTarget>();
  const prefix = `item-capture:${auth.user?.id}:${store.businessGroup.id}:${store.activeEntityId}:`;
  useEffect(() => {
    if (!photoUploadId || !photoScope?.startsWith(prefix)) return;
    let active = true,
      url = "";
    void (async () => {
      try {
        let row = (await purchasePhotos(photoScope)).find(
          (r) => r.id === photoUploadId,
        );
        if (!row) return;
        if (active) setTarget(row.target);
        if (row.file) {
          url = URL.createObjectURL(row.file);
          if (active) setPreview(url);
        }
        if (row.status !== "stored") {
          if (active)
            setState("Photo saved on device · uploading in background");
          row = await uploadProductPhoto(row);
        }
        if (!active) return;
        const item = latest.current.itemMasters.find((i) => i.id === itemId);
        if (!item || !row.asset || !row.productPhoto?.attached) return;
        let current: Record<string, unknown> = {};
        try {
          current = JSON.parse(item.notes || "{}");
        } catch {}
        if (current.photoUploadId !== row.id) return;
        if (
          current.photo !== row.asset.url ||
          current.clothingProfileId !== row.productPhoto.profileId
        )
          latest.current.updateItemMaster(itemId, {
            notes: JSON.stringify({
              ...current,
              photo: row.asset.url,
              clothingProfileId: row.productPhoto.profileId,
            }),
          });
        setPreview("");
        setState("");
      } catch {
        if (active)
          setState("Photo retained on this device · upload needs retry");
      }
    })();
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [photoUploadId, photoScope, prefix, itemId, attempt]);
  function patch(patch: Record<string, string>) {
    const item = latest.current.itemMasters.find((i) => i.id === itemId);
    if (!item) return;
    let current: Record<string, unknown> = {};
    try {
      current = JSON.parse(item.notes || "{}");
    } catch {}
    latest.current.updateItemMaster(itemId, {
      notes: JSON.stringify({ ...current, ...patch }),
    });
  }
  return (
    <>
      {preview ? (
        <img className="tf-full-photo" src={preview} alt="Saved item photo" />
      ) : null}
      {state ? <p role="status">{state}</p> : null}
      {state.includes("retry") ? (
        <button className="tf-button" onClick={() => setAttempt((n) => n + 1)}>
          Retry photo upload
        </button>
      ) : null}
      {clothingProfileId ? (
        <PhotoAnalysisState profileId={clothingProfileId} photo={meta.photo} />
      ) : null}
      {clothingProfileId && target ? (
        <ClothingEnrichment
          target={target}
          name={
            store.itemMasters.find((i) => i.id === itemId)?.item_name || "Item"
          }
          profileId={clothingProfileId}
          onProfile={(id) => patch({ clothingProfileId: id })}
          onPhoto={(photo) => patch({ photo })}
        />
      ) : null}
    </>
  );
}
