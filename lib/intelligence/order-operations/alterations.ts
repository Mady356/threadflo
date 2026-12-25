import {
  type Caveat,
  dayNumber,
  isoDay,
  proposalIdentity,
  staffSlot,
} from "../proposal-identity";

/**
 * Alteration and stitching tracker (INT-AGT-008, build-for-review).
 *
 * Tracks customer-facing service jobs (blouse stitching, fall-pico, alterations,
 * saree pre-pleating) linked to a sales order or line. It computes due-soon, overdue
 * and at-risk jobs from a stage-duration config, proposes a staff follow-up and a
 * customer update draft, and flags shipping orders that cannot ship until a linked
 * job is done. It changes no job, order or shipment.
 *
 * Proposed adapter contract (projections of existing records):
 * - `alteration_requests` (migration 065): `sale_line_id`, `ready_by` → `promisedOn`,
 *   `measurements` → `measurementsRef` (presence only), `status` not_started | in_progress
 *   | ready, latest `status_history[].at` → `statusSince`.
 * - `sales_customer_custody` (20261123085928): `order_id`, `service_line_id`, `karigar_id`
 *   → `tailorId`, `stage` received → not_started, with_karigar → with_tailor,
 *   ready → ready, handed_over → delivered. Custody has no promise date column yet:
 *   `promisedOn` comes from the sales order line, or stays null.
 * - `OrderForService` ← `sales_orders` + Order Operations fulfilment (shipping/collection).
 */

export type ServiceKind =
  | "blouse_stitching"
  | "fall_pico"
  | "alteration"
  | "saree_pre_pleating"
  | "other";
export type ServiceStatus =
  | "not_started"
  | "with_tailor"
  | "in_progress"
  | "trial"
  | "ready"
  | "delivered"
  | "cancelled";

export type ServiceJob = {
  id: string;
  revision: string;
  kind: ServiceKind;
  source: "alteration_request" | "customer_custody" | "manual";
  orderId: string;
  orderLineId: string | null;
  status: ServiceStatus;
  /** When the job entered its current status; null when unknown. */
  statusSince: string | null;
  promisedOn: string | null;
  tailorId: string | null;
  /** Reference to the stored measurements (never the measurements themselves). */
  measurementsRef: string | null;
  /** Free text from staff or the customer. Untrusted data: never read as instructions, never copied into drafts. */
  instructions?: string | null;
};

export type OrderForService = {
  orderId: string;
  reference: string;
  revision: string;
  fulfilment: "shipping" | "collection" | "unknown";
  dispatchState:
    "awaiting_dispatch" | "dispatched" | "collected" | "cancelled" | "unknown";
  shipBy: string | null;
};

/**
 * Typical remaining working days from each status to "ready", per kind. This agent's
 * choice from common tailoring turnaround, not calibrated on real data. `null` means
 * no estimate: at-risk is not computed for that status.
 */
export const SERVICE_STAGE_DAYS: Record<
  ServiceKind,
  Partial<Record<ServiceStatus, number | null>>
> = {
  blouse_stitching: {
    not_started: 7,
    with_tailor: 5,
    in_progress: 4,
    trial: 2,
    ready: 0,
  },
  fall_pico: {
    not_started: 3,
    with_tailor: 2,
    in_progress: 1,
    trial: 1,
    ready: 0,
  },
  alteration: {
    not_started: 4,
    with_tailor: 3,
    in_progress: 2,
    trial: 1,
    ready: 0,
  },
  saree_pre_pleating: {
    not_started: 2,
    with_tailor: 1,
    in_progress: 1,
    trial: 1,
    ready: 0,
  },
  other: {},
};

export const SERVICE_TRACKER_CONFIG = {
  /** Open jobs promised within this many days are due soon. */
  dueSoonDays: 2,
  /** Days a job may sit in one status before it reads as stalled (checked when statusSince is known). */
  stalledAfterDays: {
    not_started: 3,
    with_tailor: 7,
    in_progress: 7,
    trial: 3,
  } as Partial<Record<ServiceStatus, number>>,
  /** Ready jobs not handed over after this many days get a pickup/dispatch reminder. */
  readyReminderDays: 3,
  /** Kinds that need a measurements reference before work starts. */
  measurementKinds: ["blouse_stitching", "alteration"] as ServiceKind[],
};
export type ServiceTrackerConfig = typeof SERVICE_TRACKER_CONFIG;

export type ServiceFlag =
  | "overdue"
  | "at_risk"
  | "due_soon"
  | "stalled"
  | "no_promise_date"
  | "measurements_missing"
  | "ready_not_handed_over"
  | "promise_after_ship_by";

export type ServiceCase = {
  kind: "service_job";
  jobId: string;
  orderId: string;
  orderLineId: string | null;
  jobKind: ServiceKind;
  status: ServiceStatus;
  fingerprint: string;
  revision: string;
  flags: ServiceFlag[];
  priority: "high" | "review" | "info";
  promisedOn: string | null;
  daysToPromise: number | null;
  estimatedReadyOn: string | null;
  caveats: Caveat[];
  staffFollowUp: string[];
  customerUpdateDraft: string | null;
  authorizedActions: [];
};

export type ShipHold = {
  kind: "ship_hold";
  orderId: string;
  reference: string;
  fingerprint: string;
  revision: string;
  waitingOn: {
    jobId: string;
    jobKind: ServiceKind;
    status: ServiceStatus;
    promisedOn: string | null;
    orderLineId: string | null;
  }[];
  shipBy: string | null;
  detail: string;
  /** Advisory: the engine does not hold the shipment. Staff decide. */
  effect: "advisory_only";
  authorizedActions: [];
};

export type ServiceTrackerResult = {
  asOf: string;
  cases: ServiceCase[];
  shipHolds: ShipHold[];
  caveats: Caveat[];
  authorizedActions: [];
};

const OPEN: ServiceStatus[] = [
  "not_started",
  "with_tailor",
  "in_progress",
  "trial",
];
const LABEL: Record<ServiceKind, string> = {
  blouse_stitching: "blouse stitching",
  fall_pico: "fall and pico",
  alteration: "alteration",
  saree_pre_pleating: "saree pre-pleating",
  other: "tailoring work",
};

export function trackServiceJobs(input: {
  asOf: string;
  jobs: ServiceJob[];
  orders: OrderForService[];
  stageDays?: Partial<typeof SERVICE_STAGE_DAYS>;
  config?: Partial<ServiceTrackerConfig>;
}): ServiceTrackerResult {
  const config: ServiceTrackerConfig = {
    ...SERVICE_TRACKER_CONFIG,
    ...input.config,
  };
  const stageDays = { ...SERVICE_STAGE_DAYS, ...input.stageDays };
  const today = dayNumber(input.asOf);
  const caveats: Caveat[] = [];
  if (today === null) {
    return {
      asOf: input.asOf,
      cases: [],
      shipHolds: [],
      caveats: [{ code: "invalid_as_of", detail: "asOf is not a valid date." }],
      authorizedActions: [],
    };
  }
  const orders = new Map(input.orders.map((o) => [o.orderId, o]));
  const jobs = [...input.jobs].sort((a, b) => (a.id < b.id ? -1 : 1));
  const seen = new Map<string, ServiceJob>();
  for (const job of jobs) {
    const prior = seen.get(job.id);
    if (prior && prior.revision !== job.revision)
      caveats.push({
        code: "source_conflict",
        detail: `Job ${job.id} appears with two revisions; both rows are shown.`,
      });
    seen.set(job.id, job);
  }

  const cases: ServiceCase[] = [];
  for (const job of jobs) {
    if (job.status === "cancelled" || job.status === "delivered") continue;
    const order = orders.get(job.orderId);
    const jobCaveats: Caveat[] = [];
    if (!order)
      jobCaveats.push({
        code: "source_missing",
        detail: "The linked sales order is not in this snapshot.",
      });
    const flags: ServiceFlag[] = [];
    const promised = dayNumber(job.promisedOn);
    const daysToPromise = promised === null ? null : promised - today;
    const remaining = stageDays[job.kind]?.[job.status];
    const estimatedReady = remaining == null ? null : today + remaining;
    const open = OPEN.includes(job.status);

    if (job.promisedOn && promised === null)
      jobCaveats.push({
        code: "invalid_date",
        detail: "The promised date is not a valid date.",
      });
    if (promised === null && open) flags.push("no_promise_date");
    if (open && promised !== null) {
      if (promised < today) flags.push("overdue");
      else {
        if (estimatedReady !== null && estimatedReady > promised)
          flags.push("at_risk");
        if (promised - today <= config.dueSoonDays) flags.push("due_soon");
      }
      if (remaining == null)
        jobCaveats.push({
          code: "stage_duration_unknown",
          detail: `No stage-duration estimate for ${LABEL[job.kind]} in status ${job.status}; at-risk not computed.`,
        });
    }
    const since = dayNumber(job.statusSince);
    const stallLimit = config.stalledAfterDays[job.status];
    if (
      open &&
      since !== null &&
      stallLimit !== undefined &&
      today - since > stallLimit
    )
      flags.push("stalled");
    if (
      open &&
      config.measurementKinds.includes(job.kind) &&
      !job.measurementsRef
    )
      flags.push("measurements_missing");
    if (job.status === "ready") {
      if (since === null)
        jobCaveats.push({
          code: "source_missing",
          detail: "Ready date unknown; pickup reminder timing not computed.",
        });
      else if (today - since >= config.readyReminderDays)
        flags.push("ready_not_handed_over");
    }
    const shipBy = dayNumber(order?.shipBy);
    if (
      open &&
      order?.fulfilment === "shipping" &&
      shipBy !== null &&
      (promised === null || promised > shipBy)
    )
      flags.push("promise_after_ship_by");
    if (!flags.length) continue;

    const priority: ServiceCase["priority"] =
      flags.includes("overdue") || flags.includes("promise_after_ship_by")
        ? "high"
        : flags.some((f) =>
              [
                "at_risk",
                "stalled",
                "measurements_missing",
                "no_promise_date",
                "due_soon",
              ].includes(f),
            )
          ? "review"
          : "info";
    const label = LABEL[job.kind];
    const ref = order?.reference ?? staffSlot("order reference");
    const followUp: string[] = [];
    if (flags.includes("measurements_missing"))
      followUp.push(
        "Take or attach the customer's measurements before the tailor starts.",
      );
    if (flags.includes("no_promise_date"))
      followUp.push(
        "Agree a promised date with the customer and record it on the job.",
      );
    if (
      flags.some(
        (f) =>
          f === "overdue" ||
          f === "at_risk" ||
          f === "stalled" ||
          f === "due_soon",
      )
    )
      followUp.push(
        `Check with ${job.tailorId ? staffSlot("tailor or karigar name") : "the assigned tailor (none recorded)"} where the ${label} stands and when it will be ready.`,
      );
    if (flags.includes("overdue") || flags.includes("at_risk"))
      followUp.push(
        "Update the promised date on the job once the tailor confirms it.",
      );
    if (flags.includes("promise_after_ship_by"))
      followUp.push(
        "The order's ship-by date comes before this job will be ready: agree with the customer whether to wait or ship separately.",
      );
    if (flags.includes("ready_not_handed_over"))
      followUp.push(
        order?.fulfilment === "shipping"
          ? "Pack the finished item with the order for dispatch."
          : "Remind the customer the item is ready for pickup.",
      );

    const customerUpdateDraft = flags.includes("ready_not_handed_over")
      ? [
          `Namaste ${staffSlot("customer name")},`,
          `Your ${label} for order ${ref} is ready. ${order?.fulfilment === "shipping" ? `We will dispatch it with your order on ${staffSlot("dispatch date")}.` : `You can collect it from ${staffSlot("store and timings")}.`}`,
          `— ${staffSlot("store name")}`,
        ].join("\n")
      : flags.some(
            (f) =>
              f === "overdue" ||
              f === "at_risk" ||
              f === "promise_after_ship_by",
          )
        ? [
            `Namaste ${staffSlot("customer name")},`,
            `An update on the ${label} for order ${ref}: it is taking longer than we promised. We now expect it to be ready by ${staffSlot("new date confirmed with the tailor")}.`,
            `${staffSlot("apology or goodwill gesture, if any")} Please let us know if this date does not work for you.`,
            `— ${staffSlot("store name")}`,
          ].join("\n")
        : flags.includes("measurements_missing")
          ? [
              `Namaste ${staffSlot("customer name")},`,
              `To start the ${label} for order ${ref}, we need your measurements. ${staffSlot("ask them to visit, or how to share measurements")}`,
              `— ${staffSlot("store name")}`,
            ].join("\n")
          : null;

    const id = proposalIdentity(
      "service_job",
      { job: job.id },
      {
        jobRevision: job.revision,
        orderRevision: order?.revision ?? null,
        flags,
        promisedOn: job.promisedOn,
      },
    );
    cases.push({
      kind: "service_job",
      jobId: job.id,
      orderId: job.orderId,
      orderLineId: job.orderLineId,
      jobKind: job.kind,
      status: job.status,
      ...id,
      flags,
      priority,
      promisedOn: job.promisedOn,
      daysToPromise,
      estimatedReadyOn:
        estimatedReady === null || !open ? null : isoDay(estimatedReady),
      caveats: jobCaveats,
      staffFollowUp: followUp,
      customerUpdateDraft,
      authorizedActions: [],
    });
  }

  const shipHolds: ShipHold[] = [];
  for (const order of [...input.orders].sort((a, b) =>
    a.orderId < b.orderId ? -1 : 1,
  )) {
    if (
      order.fulfilment !== "shipping" ||
      order.dispatchState !== "awaiting_dispatch"
    )
      continue;
    const waiting = jobs.filter(
      (j) => j.orderId === order.orderId && OPEN.includes(j.status),
    );
    if (!waiting.length) continue;
    const waitingOn = waiting.map((j) => ({
      jobId: j.id,
      jobKind: j.kind,
      status: j.status,
      promisedOn: j.promisedOn,
      orderLineId: j.orderLineId,
    }));
    const id = proposalIdentity(
      "ship_hold",
      { order: order.orderId },
      { orderRevision: order.revision, waitingOn },
    );
    shipHolds.push({
      kind: "ship_hold",
      orderId: order.orderId,
      reference: order.reference,
      ...id,
      waitingOn,
      shipBy: order.shipBy,
      detail: `Order ${order.reference} has ${waiting.length} service job(s) not yet ready; check before packing it.`,
      effect: "advisory_only",
      authorizedActions: [],
    });
  }
  const unknownFulfilment = input.orders.filter(
    (o) =>
      o.fulfilment === "unknown" &&
      jobs.some((j) => j.orderId === o.orderId && OPEN.includes(j.status)),
  );
  if (unknownFulfilment.length)
    caveats.push({
      code: "source_missing",
      detail: `${unknownFulfilment.length} order(s) with open service jobs have unknown fulfilment; ship holds not computed for them.`,
    });

  const order = { high: 0, review: 1, info: 2 };
  cases.sort(
    (a, b) =>
      order[a.priority] - order[b.priority] ||
      (a.daysToPromise ?? 1e9) - (b.daysToPromise ?? 1e9) ||
      (a.jobId < b.jobId ? -1 : 1),
  );
  return { asOf: input.asOf, cases, shipHolds, caveats, authorizedActions: [] };
}
