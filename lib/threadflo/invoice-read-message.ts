/**
 * What staff are told when a bill read has stopped.
 *
 * A read that dies midway (the server stopped while reading) is recovered by the job's own lock:
 * its lease runs out within a minute, and the next time the purchase is opened the screen asks the
 * server to pick the same job up again (lib/server/invoice-dispatch.ts, claim_capture_job). After
 * three tries the job is marked failed. The job records a short code for why it stopped; this turns
 * that code into plain words. Text that is already a sentence is shown as it is.
 */
export const READING_STOPPED = "Reading stopped. Try again.";
export const READING_STOPPED_FOR_GOOD = "Reading stopped three times. Replace the invoice or enter it manually.";
export const READING_NEEDS_ANOTHER_TRY = "Invoice reading needs another try. Saved pages are retained.";

/** The read stopped partway: the server stopped, ran out of time, or the reader did not answer. */
const STOPPED = new Set(["worker_interrupted", "job_deadline_exceeded", "worker_failed", "provider_timeout", "provider_failure"]);

export function invoiceReadMessage(error: unknown) {
  const text = typeof error === "string" ? error.trim() : "";
  if (!text) return READING_NEEDS_ANOTHER_TRY;
  if (text === "worker_interrupted: retry limit reached") return READING_STOPPED_FOR_GOOD;
  if (STOPPED.has(text)) return READING_STOPPED;
  // Any other code the job recorded (lower-case words joined by underscores) is not for staff to read.
  if (/^[a-z0-9]+(_[a-z0-9]+)+(:.*)?$/.test(text)) return READING_NEEDS_ANOTHER_TRY;
  return text;
}
