"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ClothingProfile } from "@/lib/smart-capture/generated/clothing-profile";
import { currentViews } from "@/lib/smart-capture/views";
import { captureJSON } from "@/lib/smart-capture/client";
import { useAnalysisStatus } from "@/lib/passport/use-analysis-status";

export function CapDesignReview({
  profile,
  assetId,
  editable,
  refresh,
}: {
  profile: ClothingProfile;
  assetId: string;
  editable: boolean;
  refresh: () => Promise<unknown>;
}) {
  const path =
    "/api/capture/profiles/" +
    encodeURIComponent(profile.profile_id) +
    "/cap-match";
  const [enabled, setEnabled] = useState(false),
    [run, setRun] = useState("");
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const [choice, setChoice] = useState(""),
    [consent, setConsent] = useState(false);
  const pendingRequest = useRef("");
  const match = profile.cap_design_matches
    ?.filter((m) => m.asset_id === assetId)
    .at(-1);
  const review = profile.cap_design_reviews
    ?.filter((r) => r.asset_id === assetId)
    .at(-1);
  const reviewedMatch =
    review &&
    profile.cap_design_matches?.find(
      (r) => r.run_id === review.run_id && r.asset_id === assetId,
    );
  useEffect(() => {
    let active = true;
    if (editable)
      void captureJSON(path + "?asset=" + encodeURIComponent(assetId))
        .then((result) => {
          if (active) {
            setEnabled(result.enabled === true);
            if (typeof result.runId === "string") setRun(result.runId);
          }
        })
        .catch(() => {});
    return () => {
      active = false;
    };
  }, [assetId, editable, path]);
  useAnalysisStatus(
    run,
    (status) => {
      if (
        ["completed", "failed", "cancelled", "stale"].includes(status.status)
      ) {
        setRun("");
        setMessage(
          status.status === "completed"
            ? ""
            : "Processing stopped. Your photo is saved.",
        );
        void refresh().catch(() =>
          setMessage("Reload to see the saved result."),
        );
      }
    },
    (error) => setMessage(error.message),
  );
  if (!enabled && !match) return null;
  async function request() {
    setBusy(true);
    setMessage("");
    try {
      pendingRequest.current ||= crypto.randomUUID();
      const result = await captureJSON("/api/capture/runs", {
        profileId: profile.profile_id,
        assetIds: [assetId],
        authorizeCapComparison: true,
        requestId: pendingRequest.current,
      });
      setRun(String(result.id));
      setConsent(false);
      pendingRequest.current = "";
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Could not queue the photo.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    if (!match || !choice) return;
    setBusy(true);
    setMessage("");
    try {
      await captureJSON(path, {
        runId: match.run_id,
        assetId,
        revision: profile.revision,
        operationId: crypto.randomUUID(),
        productId: choice === "none" ? null : choice,
      });
      await refresh();
      setChoice("");
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Review could not be saved.",
      );
      await refresh().catch(() => {});
    } finally {
      setBusy(false);
    }
  }
  const title = (id: string | null) =>
    match?.candidates.find((c) => c.product_id === id)?.title;
  return (
    <section
      className="grid gap-2 rounded-xl border p-3"
      aria-label="Cap design match"
    >
      <strong>Cap design match</strong>
      <img
        src={"/api/capture/assets/" + assetId + "?view=thumbnail"}
        alt="Photo used for cap matching"
        className="h-16 w-16 object-contain"
      />
      {match && (
        <p>
          {match.outcome === "suggested"
            ? "Suggested design: " + title(match.suggested_product_id)
            : match.outcome === "manual_review"
              ? "Manual review needed."
              : "Processing incomplete. Review the photo manually."}
        </p>
      )}
      {review && (
        <p>
          Staff decision:{" "}
          {review.product_id
            ? reviewedMatch?.candidates.find(
                (c) => c.product_id === review.product_id,
              )?.title
            : "No listed design selected"}
        </p>
      )}
      {match && (
        <details>
          <summary>Compare catalogue candidates</summary>
          <ol>
            {match.candidates.map((c) => (
              <li key={c.asset_id} className="my-2 flex items-center gap-2">
                <img
                  src={"/api/capture/assets/" + c.asset_id + "?view=thumbnail"}
                  alt=""
                  className="h-12 w-12 object-contain"
                />
                <span>
                  {c.title} · {c.answer.replaceAll("_", " ")}
                  {c.confidence !== null
                    ? " · Jev confidence " + c.confidence.toFixed(2)
                    : ""}
                </span>
              </li>
            ))}
          </ol>
        </details>
      )}
      {editable && match && (
        <div className="flex flex-wrap gap-2">
          <label>
            Staff decision{" "}
            <select value={choice} onChange={(e) => setChoice(e.target.value)}>
              <option value="">Choose a result</option>
              {match.candidates.map((c, i) => (
                <option key={c.product_id} value={c.product_id}>
                  {i + 1}. {c.title}
                </option>
              ))}
              <option value="none">No listed design selected</option>
            </select>
          </label>
          <button
            type="button"
            disabled={busy || !choice}
            onClick={() => void save()}
          >
            Save decision
          </button>
        </div>
      )}
      {enabled &&
        editable &&
        !run &&
        (!match || match.outcome === "processing_error") && (
          <>
            <label>
              <input
                type="checkbox"
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
              />{" "}
              This cap photo is authorized for comparison by TypeSafe.
            </label>
            <button
              type="button"
              disabled={busy || !consent}
              onClick={() => void request()}
            >
              {match ? "Retry cap comparison" : "Check cap design"}
            </button>
          </>
        )}
      {run && <p role="status">Cap comparison queued or processing.</p>}
      {message && <p role="status">{message}</p>}
    </section>
  );
}

/** The purchase line owns both IDs. A reused catalogue thumbnail cannot create a draft-photo match. */
export function PurchaseCapDesignReview({
  profileId,
  assetId,
}: {
  profileId: string;
  assetId: string;
}) {
  const [profile, setProfile] = useState<ClothingProfile | null>(null);
  const [generation, setGeneration] = useState(0);
  const refresh = useCallback(async () => {
    setGeneration((n) => n + 1);
  }, []);
  useEffect(() => {
    let active = true;
    void captureJSON("/api/capture/profiles/" + encodeURIComponent(profileId))
      .then((data) => {
        if (active) setProfile(data.profile as ClothingProfile);
      })
      .catch(() => {
        if (active) setProfile(null);
      });
    return () => {
      active = false;
    };
  }, [profileId, generation]);
  if (
    profile?.profile_id !== profileId ||
    !currentViews(profile).some((a) => a.asset_id === assetId)
  )
    return null;
  return (
    <CapDesignReview
      key={profileId + assetId}
      profile={profile}
      assetId={assetId}
      editable
      refresh={refresh}
    />
  );
}
