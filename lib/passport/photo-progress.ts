import type { AnalysisStatus } from "./use-analysis-status";

/** Only an explicit processing response means a model is running. */
export function photoProgress(state: AnalysisStatus | null, upload?: string) {
  if (upload === "uploading")
    return {
      title: "Photo saved on device",
      detail:
        "Uploading in background. Analysis has not started. You can save your draft now.",
    };
  if (upload === "failed")
    return {
      title: "Upload needs retry",
      detail:
        "The retained photo has not finished syncing. Analysis has not started.",
    };
  if (!state)
    return { title: "Photo saved", detail: "Checking analysis status…" };
  if (state.status === "queued")
    return state.workerAvailable === false
      ? {
          title: "Analysis waiting · worker offline",
          detail:
            "Your photo is saved. No analysis worker is available right now; the model is not running. You can continue manually.",
        }
      : {
          title: "Analysis queued",
          detail:
            "Your photo is saved. Waiting for a worker to start; you can keep editing.",
        };
  if (state.status === "processing")
    return {
      title: "Analysing photo",
      detail: `Current step: ${state.stage.replaceAll("_", " ")}. Suggested details will appear for review.`,
    };
  if (
    state.status === "failed" ||
    state.result?.stages?.some((s) => s.status === "failed")
  )
    return {
      title: "Analysis needs attention",
      detail:
        "Your photo is saved. Some details could not be analysed. Review available results or retry analysis.",
    };
  if (state.status === "completed")
    return {
      title: "Analysis finished",
      detail:
        "Review the suggested details below. Unidentified features remain unknown.",
    };
  if (state.status === "cancelled")
    return {
      title: "Analysis stopped",
      detail:
        "Your photo is still saved. Start analysis again whenever needed.",
    };
  if (state.status === "stale")
    return {
      title: "Photos changed",
      detail: "Analyse the current photos to refresh the breakdown.",
    };
  return {
    title: "Analysis status unavailable",
    detail: "Your photo is saved. Reopen the item to check again.",
  };
}
