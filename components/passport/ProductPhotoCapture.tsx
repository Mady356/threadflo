"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/lib/auth";
import {
  purchasePhotos,
  type PurchasePhoto,
} from "@/lib/threadflo/purchase-photo-outbox";
import {
  retainProductPhoto,
  uploadProductPhoto,
} from "@/lib/passport/photo-upload";
import { captureJSON } from "@/lib/smart-capture/client";
import { useAnalysisStatus } from "@/lib/passport/use-analysis-status";
import { photoProgress } from "@/lib/passport/photo-progress";
import { currentViews } from "@/lib/smart-capture/views";
import { captureRole, isDesignDetail } from "@/lib/smart-capture/photo-purpose";
import { GuidedProductCamera } from "@/components/vision/GuidedProductCamera";
import type { CaptureTarget } from "@/lib/server/smart-capture";
import type { ClothingProfile } from "@/lib/smart-capture/generated/clothing-profile";

export function ProductPhotoCapture({
  open,
  onClose,
  target,
  profile,
  role: initialRole,
  replaceId,
  onChanged,
  initialRunId,
}: {
  open: boolean;
  onClose: () => void;
  target: CaptureTarget;
  profile: ClothingProfile | null;
  role: string;
  replaceId?: string;
  onChanged: () => void;
  initialRunId?: string;
}) {
  const auth = useAuth(),
    scope = `product-photo:${auth.user?.id}:${auth.user?.businessId}:${target.entity}:${target.targetId}:${target.lineId}`;
  const [role, setRole] = useState(initialRole),
    [main, setMain] = useState(false),
    [row, setRow] = useState<PurchasePhoto>(),
    [stage, setStage] = useState(""),
    [error, setError] = useState(""),
    [details, setDetails] = useState(false),
    [hasDetail, setHasDetail] = useState(false),
    [pollKey, setPollKey] = useState(0);
  const live = useRef(true),
    changed = useRef(onChanged),
    scopeRef = useRef(scope);
  changed.current = onChanged;
  scopeRef.current = scope;
  const currentProfile = useRef(profile);
  currentProfile.current = profile;
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(() => {
    if (open) {
      setRole(initialRole);
      setMain(!currentProfile.current?.assets.length);
      setError("");
    }
  }, [open, initialRole, profile?.profile_id]);
  const send = useCallback(async (saved: PurchasePhoto) => {
    if (live.current && scopeRef.current === saved.scope) {
      setRow(saved);
      setStage("Saved on device · Uploading");
    }
    try {
      const complete = await uploadProductPhoto(saved);
      if (live.current && scopeRef.current === saved.scope) {
        setRow(complete);
        setStage("Photo attached · Analysis pending");
        changed.current();
      }
    } catch (e) {
      if (live.current && scopeRef.current === saved.scope) {
        setStage("Saved on device · Retry needed");
        setError(e instanceof Error ? e.message : "Retry retained photo");
      }
    }
  }, []);
  useEffect(() => {
    let active = true;
    setRow(undefined);
    setStage("");
    setHasDetail(false);
    const recover = () => {
      void purchasePhotos(scope)
        .then((rows) => {
          if (!active) return;
          setHasDetail(rows.some(isDesignDetail));
          const last = rows.sort((a, b) => b.createdAt - a.createdAt)[0];
          if (last) {
            setRow(last);
            setStage(
              last.productPhoto?.attached
                ? "Photo attached · Analysis pending"
                : "Saved on device · Retry needed",
            );
          }
          for (const pending of rows.filter((r) => r.status === "pending"))
            void send(pending);
        })
        .catch((e) => {
          if (active) setError(e.message);
        });
    };
    recover();
    window.addEventListener("online", recover);
    return () => {
      active = false;
      window.removeEventListener("online", recover);
    };
  }, [scope, send]);
  const observed = useRef("");
  useAnalysisStatus(
    row ? row.productPhoto?.runId : initialRunId,
    (r) => {
      setStage(photoProgress(r).title);
      const key = `${r.id}:${r.current_profile_revision}`;
      if (
        typeof r.current_profile_revision === "number" &&
        observed.current !== key
      ) {
        observed.current = key;
        changed.current();
      }
      if (["failed", "stale", "cancelled"].includes(r.status))
        setError("Photo attached. Analysis unavailable; you can keep working.");
    },
    (e) => {
      setStage("Photo attached · Analysis status unavailable");
      setError(e.message);
    },
    pollKey,
  );
  const existingDetail =
    hasDetail ||
    Boolean(
      profile &&
      currentViews(profile).some(
        (a) =>
          a.kind === "image" &&
          a.roles.some((r) =>
            ["body_detail", "border_detail", "material_detail"].includes(r),
          ),
      ),
    );
  const detailPurpose = initialRole.endsWith("_detail");
  return (
    <>
      {stage && !open ? (
        <button
          type="button"
          className="pp-row pp-analysis"
          onClick={() => setDetails(true)}
        >
          {stage}
        </button>
      ) : null}
      {details ? (
        <div className="pp-shade">
          <section
            className="pp-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="Photo status"
          >
            <header>
              <h2>Photo status</h2>
              <button type="button" onClick={() => setDetails(false)}>
                Close
              </button>
            </header>
            <div className="pp-sheet-scroll">
              <p>{stage}</p>
              {error ? <p role="alert">{error}</p> : null}
              <p>You can keep working. Suggestions appear when available.</p>
              {row ? (
                <button
                  type="button"
                  onClick={() => {
                    setError("");
                    void purchasePhotos(scope)
                      .then(async (rows) => {
                        const pending = rows.filter(
                          (r) => r.status !== "stored",
                        );
                        if (pending.length) {
                          for (const saved of pending) await send(saved);
                        } else if (row.productPhoto?.runId) {
                          await captureJSON(
                            `/api/capture/runs/${row.productPhoto.runId}`,
                            {},
                          );
                          setPollKey((k) => k + 1);
                        }
                      })
                      .catch((e) => setError(e.message));
                  }}
                >
                  Retry retained photos / analysis
                </button>
              ) : null}
            </div>
          </section>
        </div>
      ) : null}
      {open ? (
        <GuidedProductCamera
          key={`${scope}:${replaceId || "add"}`}
          purpose={detailPurpose ? "design_detail" : "overview"}
          context={replaceId ? "Replace selected photo" : "Product photo"}
          offerDetail={
            !replaceId && initialRole === "overview" && !existingDetail
          }
          onClose={onClose}
          onDone={onClose}
          reviewOptions={
            !detailPurpose ? (
              <details>
                <summary>Photo options</summary>
                <label>
                  Photo role{" "}
                  <select
                    value={role}
                    onChange={(e) => setRole(e.target.value)}
                  >
                    {[
                      "overview",
                      "front",
                      "back",
                      "body_detail",
                      "border_detail",
                      "pallu",
                      "neckline_detail",
                      "sleeve_detail",
                      "material_detail",
                      "label",
                    ].map((r) => (
                      <option key={r}>{r}</option>
                    ))}
                  </select>
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={main}
                    onChange={(e) => setMain(e.target.checked)}
                  />{" "}
                  Use as main photo
                </label>
              </details>
            ) : undefined
          }
          onRetain={async (file, purpose, quality) => {
            const detail = purpose === "design_detail";
            const saved = await retainProductPhoto(
              file,
              target,
              {
                profileId: profile?.profile_id,
                category: profile?.catalogue_kind || "unknown",
                role:
                  detail && detailPurpose
                    ? initialRole
                    : captureRole(purpose, role),
                replaceId: detail && !detailPurpose ? undefined : replaceId,
                makeMain: detail ? false : main,
                capturePurpose: purpose,
                captureQuality: quality,
              },
              scope,
            );
            if (detail) setHasDetail(true);
            setStage("Saved on device");
            void send(saved);
          }}
        />
      ) : null}
    </>
  );
}
