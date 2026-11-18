/**
 * Universal sharing — shared types.
 *
 * Threadflo prepares the content; the device's share sheet (or a download /
 * copied link) hands it to WhatsApp or any other app. Threadflo never sends a
 * message itself and never learns who received it.
 */

export type ShareSourceType = "purchase" | "sale" | "production_job" | "product" | "stock_view" | "report";
export type ShareIntent = "document" | "original" | "photos" | "record_link" | "summary";

export type ShareRequest = {
  sourceType: ShareSourceType;
  sourceId: string;
  intent?: ShareIntent;
  selectedAssetIds?: string[];
};

/** One thing the user can choose to share from a record. */
export type ShareOption = {
  sourceId?: string;
  id: string;
  intent: ShareIntent;
  label: string;
  detail?: string;
  /** file: a copy leaves Threadflo; link: opens the record for people who already have access; text: words only. */
  kind: "file" | "link" | "text";
  /** Why it can't be shared right now (shown, not hidden). */
  unavailable?: string;
  /** Photo choices: the user picks which. */
  assets?: { id: string; label: string; thumbnail?: string }[];
  defaultSelected?: boolean;
  /** Visual group in the share sheet. */
  group?: "Documents" | "Product photos" | "Videos";
  /** Which of this option's files start selected. Defaults to the first file. */
  defaultAssets?: "all" | "first";
};

/** Prepared content, ready for one user-activated share call. */
export type SharePayload = {
  title: string;
  files: File[];
  text?: string;
  url?: string;
};

export type ShareOutcome =
  | { status: "shared" } // handoff to the share sheet completed; not proof of delivery
  | { status: "cancelled" }
  | { status: "unsupported"; reason: string }
  | { status: "failed"; reason: string };

/** Fields a recipient-safe export may contain, by source. Anything else is never included. */
export type ShareContext = {
  /** Where to return; the share sheet never navigates away. */
  origin: string;
};
