export type UnifiedStatus = "uploaded" | "processing" | "needs_review" | "completed" | "failed";

export function toUnifiedDocumentStatus(status: string): UnifiedStatus {
  switch (status) {
    case "queued": return "processing";
    case "processing": return "processing";
    case "ready": return "completed";
    case "needs_review": return "needs_review";
    case "failed": return "failed";
    default: return "processing";
  }
}

export function toUnifiedVisualStatus(status: string): UnifiedStatus {
  switch (status) {
    case "queued": return "processing";
    case "processing": return "processing";
    case "ready": return "completed";
    case "needs_review": return "needs_review";
    case "failed": return "failed";
    default: return "processing";
  }
}
