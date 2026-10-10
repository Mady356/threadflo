"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { X, Camera, Upload } from "lucide-react";
import { GuidedProductCamera } from "@/components/smart-capture/GuidedProductCamera";
import { retainProductPhoto } from "@/lib/passport/photo-upload";
import { useAuth } from "@/lib/auth";
import {
  purchasePhotos,
  storePurchasePhoto,
  type PurchasePhoto,
} from "@/lib/threadflo/purchase-photo-outbox";
import { uploadProductPhoto } from "@/lib/passport/photo-upload";
import { captureJSON } from "@/lib/smart-capture/client";
import {useAnalysisStatus} from '@/lib/passport/use-analysis-status';
import {photoProgress} from '@/lib/passport/photo-progress';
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
  const [file, setFile] = useState<File>(),
    [preview, setPreview] = useState(""),
    [role, setRole] = useState(initialRole),
    [main, setMain] = useState(false),
    [error, setError] = useState(""),
    [row, setRow] = useState<PurchasePhoto>(),
    [busy, setBusy] = useState(false),
    [stage, setStage] = useState(""),
    [details, setDetails] = useState(false),
    [guided, setGuided] = useState(false);
  const [pollKey, setPollKey] = useState(0);
  const photo = useRef<HTMLInputElement>(null),
    upload = useRef<HTMLInputElement>(null),
    live = useRef(true),
    changed = useRef(onChanged);
  const sheetRoot = useRef<HTMLDivElement>(null),
    closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open && !details) return;
    const previous = document.activeElement as HTMLElement | null,
      buttons = () =>
        Array.from(
          sheetRoot.current?.querySelectorAll<HTMLElement>(
            "button:not(:disabled),input:not([hidden]),select,a[href]",
          ) || [],
        );
    buttons()[0]?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (!busy) {
          if (details) setDetails(false);
          else closeRef.current();
        }
      }
      if (e.key === "Tab") {
        const all = buttons(),
          first = all[0],
          last = all.at(-1);
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("keydown", key, true);
      previous?.focus();
    };
  }, [open, details, busy]);
  changed.current = onChanged;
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
      setFile(undefined);
      setGuided(false);
      setError("");
    }
  }, [open, initialRole, profile?.profile_id]);
  useEffect(() => {
    if (!file) {
      setPreview("");
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  const send = useCallback(async (saved: PurchasePhoto) => {
    setRow(saved);
    setStage("Saving photo");
    try {
      const complete = await uploadProductPhoto(saved);
      if (live.current) {
        setRow(complete);
        setStage("Photo saved · Finding details");
        changed.current();
      }
    } catch (e) {
      if (live.current) {
        const latest = (await purchasePhotos(scope)).find(
          (r) => r.id === saved.id,
        );
        setRow(latest || saved);
        setStage(
          latest?.productPhoto?.attached
            ? "Analysis unavailable · photo retained"
            : "Photo save needs attention",
        );
        setError(e instanceof Error ? e.message : "Retry saved photo");
      }
    }
  }, [scope]);
  useEffect(() => {
    let active = true;
    void purchasePhotos(scope)
      .then((rows) => {
        const latest = rows.sort((a, b) => b.createdAt - a.createdAt)[0];
        if (!active || !latest) return;
        setRow(latest);
        for(const pending of rows.filter(r=>r.status==='pending'))void send(pending);
        if (latest.status === "pending") setStage('Saving photo');
        else if (latest.status === "failed") {
          setStage(
            latest.productPhoto?.attached
              ? "Analysis unavailable · photo retained"
              : "Photo save needs attention",
          );
          setError(latest.error || "Retry saved photo");
        } else setStage("Photo saved · Finding details");
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [scope, send]);
  const observedRun=useRef<{id:string;revision:number}>();
  useAnalysisStatus(initialRunId||row?.productPhoto?.runId,r=>{
    setStage(photoProgress(r).title);
    if(typeof r.current_profile_revision==='number'&&(observedRun.current?.id!==r.id||observedRun.current?.revision!==r.current_profile_revision)){
      observedRun.current={id:r.id,revision:r.current_profile_revision};changed.current();
    }
    if(r.status==='completed'){
      const partial=r.result?.stages?.some(s=>s.status==='failed');
      if(partial)setError('Your photo is saved. Some analysis could not finish.');
    }else if(['failed','stale','cancelled'].includes(r.status)){
      setError('Your photo is saved. Retry analysis when ready.');
    }
  },e=>{setStage('Photo saved · Status unavailable');setError(e.message);},pollKey);
  async function retainGuidedPhoto(original: File, purpose: "overview" | "detail") {
    const saved = await retainProductPhoto(original, target, {
      profileId: currentProfile.current?.profile_id,
      category: currentProfile.current?.catalogue_kind || "unknown",
      role: purpose === "detail" ? "body_detail" : role,
      replaceId: purpose === "overview" ? replaceId : undefined,
      makeMain: purpose === "overview" ? main : false,
    }, scope);
    setRow(saved);
    setStage("Photo saved on device · uploading");
    void send(saved);
  }
  async function save() {
    if (!file || busy) return;
    setBusy(true);
    setError("");
    try {
      const next: PurchasePhoto = {
        id: crypto.randomUUID(),
        scope,
        lineId: target.lineId || "main",
        target,
        file,
        createdAt: Date.now(),
        status: "pending",
        productPhoto: {
          profileId: profile?.profile_id,
          category: profile?.catalogue_kind || "unknown",
          role,
          replaceId,
          makeMain: main,
        },
      };
      await storePurchasePhoto(next);
      onClose();
      void send(next);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Keep this photo open and retry.",
      );
    } finally {
      setBusy(false);
    }
  }
  const choose = (f?: File) => {
    if (!f) return;
    if (
      !["image/jpeg", "image/png", "image/webp"].includes(f.type) ||
      f.size > 25 * 1024 * 1024
    ) {
      setError("Choose a JPG, PNG or WebP photo up to 25 MB.");
      return;
    }
    setError("");
    setFile(f);
  };
  return (
    <>
      {stage && !open ? (
        <button className="pp-row pp-analysis" onClick={() => setDetails(true)}>
          <span>{stage}</span>
        </button>
      ) : null}
      {details ? (
        <div className="pp-shade" ref={sheetRoot}>
          <section
            className="pp-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="Photo status"
          >
            <header>
              <h2>Photo status</h2>
              <button
                aria-label="Close photo status"
                onClick={() => setDetails(false)}
              >
                <X />
              </button>
            </header>
            <div className="pp-sheet-scroll">
              <p>{stage}</p>
              {error ? <p role="alert">{error}</p> : null}
              <p>You can keep working. Suggestions appear here when ready.</p>
              {error && row ? (
                <button
                  className="pp-primary"
                  onClick={() => {
                    setError("");
                    if (stage === "Photo saved · Status unavailable") {
                      setPollKey((k) => k + 1);
                      return;
                    }
                    if (row.productPhoto?.runId)
                      void captureJSON(
                        `/api/capture/runs/${row.productPhoto.runId}`,
                        {},
                      )
                        .then(() => {
                          setRow({ ...row, status: "pending" });
                          setPollKey((k) => k + 1);
                        })
                        .catch((e) => setError(e.message));
                    else void send(row);
                  }}
                >
                  Try again
                </button>
              ) : null}
            </div>
            <footer className="pp-footer">
              <button className="pp-primary" onClick={() => setDetails(false)}>
                Back to product
              </button>
            </footer>
          </section>
        </div>
      ) : null}
      {open ? (
        <div className="pp-shade" ref={sheetRoot}>
          <section
            className="pp-sheet"
            role="dialog"
            aria-modal="true"
            aria-label={replaceId ? "Replace photo" : "Add photo"}
          >
            <header>
              <h2>{replaceId ? "Replace photo" : "Add photo"}</h2>
              <button
                aria-label="Cancel photo"
                onClick={() => { if (guided) setGuided(false); else onClose(); }}
                disabled={busy}
              >
                <X />
              </button>
            </header>
            <div className="pp-sheet-scroll">
              {guided ? (
                <GuidedProductCamera
                  initialPurpose={role.includes("detail") || role === "pallu" ? "detail" : "overview"}
                  allowDetail={!replaceId && role === "overview"}
                  onUse={retainGuidedPhoto}
                  onFinish={() => { setGuided(false); onClose(); }}
                  onClose={() => setGuided(false)}
                />
              ) : null}
              <div hidden={guided}>
              <input
                ref={photo}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                capture="environment"
                hidden
                onChange={(e) => {
                  choose(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
              <input
                ref={upload}
                aria-label="Choose product photo"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                hidden
                onChange={(e) => {
                  choose(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
              <div className="pp-capture-actions">
                <button
                  className="pp-primary"
                  onClick={() => setGuided(true)}
                >
                  <Camera size={18} /> Guided camera
                </button>
                <button
                  className="pp-option"
                  onClick={() => upload.current?.click()}
                >
                  <Upload size={18} /> Choose file
                </button>
              </div>
              {preview ? (
                <>
                  <img
                    className="pp-capture-preview"
                    src={preview}
                    alt="New photo preview"
                  />
                  <button
                    className="pp-link"
                    onClick={() => photo.current?.click()}
                  >
                    Retake
                  </button>
                </>
              ) : (
                <p className="pp-caption">JPG, PNG or WebP · up to 25 MB</p>
              )}
              <label className="pp-field">
                Photo role
                <select value={role} onChange={(e) => setRole(e.target.value)}>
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
                  ].map((v) => (
                    <option key={v} value={v}>
                      {v.replaceAll("_", " ")}
                    </option>
                  ))}
                </select>
              </label>
              <label className="pp-check">
                <input
                  type="checkbox"
                  checked={main}
                  onChange={(e) => setMain(e.target.checked)}
                />{" "}
                Use as main photo
              </label>
              {error ? <p role="alert">{error}</p> : null}
              </div>
            </div>
            {!guided ? <footer className="pp-footer pp-capture-actions">
              <button onClick={onClose} disabled={busy}>
                Cancel
              </button>
              <button
                className="pp-primary"
                disabled={!file || busy}
                onClick={() => void save()}
              >
                {busy ? "Saving photo…" : "Save photo"}
              </button>
            </footer> : null}
          </section>
        </div>
      ) : null}
    </>
  );
}
