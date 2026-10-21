/** Server-only opt-in. Native sharing never requires this flag. */
export function automationsAllowed() {
  return process.env.COMMS_AUTOMATIONS_ALLOWED === "true";
}
