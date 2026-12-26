/**
 * "Use your own Excel or CSV" on Import / export is off unless the server is told otherwise.
 *
 * The server reads `THREADFLO_START_FROM_FILES`. Only the exact value `1` turns it on.
 * Blank, missing or anything else keeps it off. It is not a `NEXT_PUBLIC_` value, so a
 * browser never reads it: the browser is told through the workspace bootstrap (`flags.startFromFiles`).
 *
 * Off means: the control is not shown, and the route answers 404 before it signs anyone in or reads a byte.
 * The template import does not use this switch and is the same either way.
 */
export const START_FROM_FILES_SWITCH = "THREADFLO_START_FROM_FILES";

export function startFromFilesOn(value: string | undefined = process.env.THREADFLO_START_FROM_FILES) {
  return value?.trim() === "1";
}
