import type { BrainReadStatus } from "./scoped-session";

export type FounderReadiness = {
  founder: "verified" | "authorization_required";
  ledger: "available" | "unavailable";
  brain: BrainReadStatus | null;
  brainWrite: "fixture" | "setup_required" | "section_required" | "authorization_required";
  chatgpt: "unverified";
  scopedClient: "grant_ready" | "setup_required";
  worker: "online" | "offline" | "unavailable";
};

export type CodexReadiness = {
  state: "included" | "subscription_unverified" | "included_quota_unverified" | "included_quota_unavailable" | "probe_unavailable";
  reason?: string;
  overflowConfirmedOff?: boolean;
};
