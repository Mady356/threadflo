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
    return { title: "Photo saved · Analysis not started", detail: "No analysis run is linked to this photo." };
  if (state.status === "queued")
    return state.workerAvailable === false
      ? {
          title: "Photo saved · Analysis service unavailable",
          detail:
            "Your photo is saved. No analysis worker is available right now; the model is not running. You can continue manually.",
        }
      : {
          title: "Waiting for analysis",
          detail:
            "Your photo is saved. Waiting for a worker to start; you can keep editing.",
        };
  if (state.status === "processing")
    return {
      title: "Finding details",
      detail: "Analysis is running. Available suggestions can be reviewed while remaining steps finish.",
    };
  if (
    !['stale','cancelled'].includes(state.status) && state.result?.stages?.some((s) => ['failed','unavailable'].includes(s.status)) && (state.suggestionCount||0)>0
  )
    return {
      title: "Some suggestions available",
      detail:
        "Your photo is saved. Some details could not be analysed. Review available results or retry analysis.",
    };
  if (state.status === 'failed')return {title:'Photo saved · Analysis failed',detail:'Review retained details or retry the saved photo.'};
  if (state.status === "completed")
    return {
      title: (state.suggestionCount||0)>0?'Suggestions ready':(state.reviewedCount||0)>0?'Reviewed details saved':'No reliable details found',
      detail:
        (state.suggestionCount||0)>0?"Review the suggested details below. Unidentified features remain unknown.":(state.reviewedCount||0)>0?"Your reviewed values remain unchanged.":"Your photo is saved. Add another view or enter details manually.",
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
