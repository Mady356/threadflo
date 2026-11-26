/** Server-controlled. Unset means off, including production. */
export function guidedCaptureEnabled() {
  return process.env.THREADFLO_GUIDED_CAPTURE === "1";
}
