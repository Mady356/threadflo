"use client";
import { useEffect, useState } from "react";
import { captureJSON } from "@/lib/smart-capture/client";
import {
  useAnalysisStatus,
  type AnalysisStatus,
} from "@/lib/passport/use-analysis-status";
import { resolveProductKnowledge } from "@/lib/passport/resolved";
import type { ClothingProfile } from "@/lib/smart-capture/generated/clothing-profile";
function usefulSuggestions(profile: unknown) {
  return resolveProductKnowledge(profile as ClothingProfile).fields.reduce(
    (n, f) =>
      n + f.suggestions.filter((o) => o.availability === "value").length,
    0,
  );
}
export function PhotoAnalysisState({
  profileId,
  photo,
  upload,
}: {
  profileId?: string;
  photo?: string;
  upload?: string;
}) {
  const [run, setRun] = useState(""),
    [state, setState] = useState<AnalysisStatus | null>(null),
    [count, setCount] = useState(0),
    [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    setRun("");
    setState(null);
    setCount(0);
    setError("");
    if (profileId)
      void captureJSON(`/api/capture/profiles/${profileId}`)
        .then((r) => {
          if (!active) return;
          setCount(usefulSuggestions(r.profile));
          setRun(String((r.run as { id?: string })?.id || ""));
        })
        .catch(() => {
          if (active)
            setError("Photo details unavailable · retry opening item");
        });
    return () => {
      active = false;
    };
  }, [profileId]);
  useAnalysisStatus(
    run,
    (r) => {
      setState(r);
      if (r.status === "completed" && profileId)
        void captureJSON(`/api/capture/profiles/${profileId}`)
          .then((r) => {
            setCount(usefulSuggestions(r.profile));
          })
          .catch(() => setError("Saved details unavailable."));
    },
    () => setError("Analysis status unavailable"),
  );
  const partial = state?.result?.stages?.some((s) => s.status === "failed");
  const message =
    upload === "uploading"
      ? "Photo waiting to upload"
      : upload === "failed"
        ? "Photo upload needs retry"
        : error ||
          (!photo
            ? "Add photo"
            : state?.status === "queued"
              ? state.workerAvailable === false
                ? "Photo saved · Analysis unavailable"
                : "Waiting for analysis"
              : state?.status === "processing"
                ? "Finding details"
                : state?.status === "failed" || partial
                  ? "Photo saved · Retry analysis"
                  : state?.status === "stale"
                    ? "Photo changed · Analyze again"
                    : state?.status === "completed"
                      ? count
                        ? "Suggestions ready"
                        : "No reliable details found"
                      : count
                        ? "Saved analysis available"
                        : "Photo saved");
  return (
    <small className="pe-photo-state" role="status">
      {message}
    </small>
  );
}
