import { SIGNAL_NAMES, type SignalName } from "@/lib/intelligence/pilot-pulse/types";

/**
 * Which of Pilot Pulse's kinds of record the app reads for the pilot (docs/architecture/hq-pilots.md). The app's sender,
 * its database function and HQ all go by this one list: HQ refuses the two below even if they are sent.
 *
 * health_unattributed: its rows belong to no business, so they are about no shop.
 * sign_ins: it reads the sign-in table, which the server's own login may not read. Widening that is a separate decision.
 */
export const NOT_READ: SignalName[] = ["health_unattributed", "sign_ins"];
export const PILOT_SIGNALS: SignalName[] = SIGNAL_NAMES.filter(name => !NOT_READ.includes(name));
/** The most businesses one run reads. HQ's page holds as many shops. */
export const MAX_BUSINESSES = 40;
/** India days of counts on the page, today included. */
export const WINDOW_DAYS = 7;
