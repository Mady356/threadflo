import { businessToday } from "./business-calendar";

/**
 * Today's accounting date for user-entered dates (returns, corrections, payments, fulfilment).
 * It is the business day in the configured business timezone (Asia/Kolkata by default), not the
 * device's local day, so a phone set to another timezone cannot date a transaction a day early or late.
 */
export function accountingToday(timeZone?: string | null) {
  return businessToday(timeZone);
}
