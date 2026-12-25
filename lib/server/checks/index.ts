/** One reader for each in-app check. Each one authorises the person itself, then reads. */
import { alterationsCheck } from "./alterations";
import { catalogueCheck } from "./catalogue";
import { itemReturnsCheck } from "./item-returns";
import { paymentReminderCheck } from "./payment-reminder";
import { supplierDeliveriesCheck } from "./supplier-deliveries";
import { tallyReasonCheck } from "./tally-reason";
import { workerPiecesCheck } from "./worker-pieces";

/** Returns what the screen shows, or null when there is nothing worth saying. */
export type CheckReader = (request: { entity: string; params: URLSearchParams }) => Promise<unknown | null>;

export const CHECKS: Record<string, CheckReader> = {
  alterations: alterationsCheck,
  catalogue: catalogueCheck,
  "item-returns": itemReturnsCheck,
  "payment-reminder": paymentReminderCheck,
  "supplier-deliveries": supplierDeliveriesCheck,
  "tally-reason": tallyReasonCheck,
  "worker-pieces": workerPiecesCheck,
};
