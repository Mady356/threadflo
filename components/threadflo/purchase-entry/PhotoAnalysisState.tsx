"use client";
import { useEffect, useState } from "react";
import { captureJSON } from "@/lib/smart-capture/client";
import {
  useAnalysisStatus,
  type AnalysisStatus,
} from "@/lib/passport/use-analysis-status";
import { photoProgress } from "@/lib/passport/photo-progress";

export function PhotoAnalysisState({
  profileId,
  photo,
  upload,
  compact = false,
}: {
  profileId?: string;
  photo?: string;
  upload?: string;
  compact?: boolean;
}) {
  const [run, setRun] = useState(""),
    [state, setState] = useState<AnalysisStatus | null>(null),
    [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    setRun("");
    setState(null);
    setError("");
    if (profileId)
      void captureJSON(`/api/capture/profiles/${profileId}`)
        .then((r) => {
          if (!active) return;
          const job = r.run as AnalysisStatus | undefined;
          if (job) {
            setRun(job.id);
            setState(job);
          } else setError("Photo saved · Analysis not started");
        })
        .catch(() => {
          if (active) setError("Photo saved · analysis status unavailable");
        });
    return () => {
      active = false;
    };
  }, [profileId]);
  useAnalysisStatus(
    run,
    (r) => {
      setError("");
      setState(r);
    },
    () => setError("Analysis status unavailable · reopen the item to retry"),
  );
  const progress =
    !profileId && !upload
      ? {
          title: "Photo saved · Analysis not started",
          detail:
            "No analysis is linked yet. Open the item to start or review its analysis.",
        }
      : photoProgress(state, upload);
  return (
    <small className="pe-photo-state" role="status">
      {!photo && !upload ? "Add photo" : error || progress.title}
      {(photo || upload) && !error && !compact ? (
        <span className="block text-xs mt-1">{progress.detail}</span>
      ) : null}
    </small>
  );
}
