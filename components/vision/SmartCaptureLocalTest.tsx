"use client";
import { useEffect, useState } from "react";
import { GuidedProductCamera } from "./GuidedProductCamera";
import {
  purchasePhotos,
  type PurchasePhoto,
} from "@/lib/threadflo/purchase-photo-outbox";
import { retainProductPhoto } from "@/lib/passport/photo-upload";
import { captureRole, isDesignDetail } from "@/lib/smart-capture/photo-purpose";
const scope = "smart-capture-local-qa-v1";
/** Explicit local-only fixture: real IndexedDB retention, no network finalization. */
export function SmartCaptureLocalTest() {
  const [open, setOpen] = useState(false),
    [rows, setRows] = useState<PurchasePhoto[]>([]),
    [fail, setFail] = useState(false),
    [item, setItem] = useState(1);
  useEffect(() => {
    void purchasePhotos(scope).then(setRows);
  }, []);
  const own = rows.filter((r) => r.lineId === String(item)),
    overview = own.filter((r) => !isDesignDetail(r)).at(-1);
  return (
    <main style={{ padding: 20, maxWidth: 700, margin: "auto" }}>
      <h1>Smart Capture · local test</h1>
      <p>
        Device-only test photos. No cloud upload, database writes, inference, or
        product changes.
      </p>
      <p>
        Item {item} · Main photo operation:{" "}
        <span data-testid="main-photo">{overview?.id || "none"}</span>
      </p>
      <button type="button" onClick={() => setOpen(true)}>
        Open Smart Capture
      </button>
      <button type="button" onClick={() => setItem((i) => i + 1)}>
        Next item
      </button>
      <label>
        <input
          type="checkbox"
          checked={fail}
          onChange={(e) => setFail(e.target.checked)}
        />{" "}
        Simulate retention failure
      </label>
      <p>
        <a href="?purchase=1">
          Test the actual Purchase photo integration (cloud paused)
        </a>
      </p>
      <ul>
        {rows.map((r) => (
          <li key={r.id} data-testid="retained-photo">
            Item {r.lineId} · {r.productPhoto?.capturePurpose} ·{" "}
            {r.productPhoto?.captureQuality?.width}×
            {r.productPhoto?.captureQuality?.height} · {r.file?.size} original
            bytes · Saved on device
          </li>
        ))}
      </ul>
      {open ? (
        <GuidedProductCamera
          context={`Local test · Item ${item}`}
          offerDetail={!own.some(isDesignDetail)}
          onClose={() => setOpen(false)}
          onDone={() => setOpen(false)}
          onRetain={async (file, purpose, quality) => {
            if (fail) {
              setFail(false);
              throw Error(
                "Simulated storage failure. Photo is not saved; keep it open and retry.",
              );
            }
            await retainProductPhoto(
              file,
              {
                entity: "local-qa",
                mode: "product",
                targetType: "draft",
                targetId: "local-smart-capture",
                lineId: String(item),
              },
              {
                category: "unknown",
                role: captureRole(purpose),
                makeMain: false,
                capturePurpose: purpose,
                captureQuality: quality,
              },
              scope,
            );
            setRows(await purchasePhotos(scope));
          }}
        />
      ) : null}
    </main>
  );
}
