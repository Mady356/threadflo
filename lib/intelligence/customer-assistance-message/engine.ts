import { createHash } from "node:crypto";
import { classifyMessage, indexCatalogue } from "./classify";
import { buildDraft, itemLabel } from "./draft";
import {
  canonicalColour,
  normalise,
  normaliseSize,
  quantityIn,
  scrub,
  sizeOf,
  tokens,
} from "./text";
import type {
  CatalogueItem,
  MessageAnalysis,
  MessageHelperInput,
  MessageHelperResult,
  ProductReference,
} from "./types";

/**
 * Customer Assistance message helper (INT-AGT-006, deterministic, offline).
 *
 * A staff member pastes one customer message while a product or order is open.
 * The helper says what is being asked, matches it to the catalogue and the
 * open record, lists what staff must confirm and prepares an unsent draft from
 * reviewed facts only. It does not read channels or threads, keep the message,
 * send anything, mark anything paid or write any record. A payment message is
 * a claim for Cash to verify. `authorizedActions` is always empty.
 */

const HOUR = 3600_000;
const GAP = /^(catalogue_missing|catalogue_stale|orders_unchecked)/;

/** Letters-only digest so a derived id can never look like a phone number. */
function digest(parts: unknown[]): string {
  const hex = createHash("sha256")
    .update(JSON.stringify(parts))
    .digest("hex")
    .slice(0, 16);
  return hex.replace(/[0-9a-f]/g, (c) => "abcdefghijklmnop"[parseInt(c, 16)]);
}

/** Removes phone numbers and handles from every string, except derived digests. */
function scrubAll<T>(value: T): T {
  const none = new Set<string>();
  if (typeof value === "string") return scrub(value, none) as T;
  if (Array.isArray(value)) return value.map((v) => scrubAll(v)) as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value))
      out[k] = k === "messageRevision" ? v : scrubAll(v);
    return out as T;
  }
  return value;
}

/**
 * With a product open, a message that names no product is about that product:
 * narrow its variants by the sizes and colours the message mentions. One match
 * is a reference; several stay ambiguous and are asked about.
 */
function referencesForOpenProduct(
  text: string,
  skus: string[],
  items: CatalogueItem[],
  trusted: boolean,
): ProductReference[] {
  const own = items.filter((i) => skus.includes(i.sku));
  if (!own.length) return [];
  const toks = tokens(normalise(text));
  const { quantity, stated } = quantityIn(toks);
  const sizes = new Set(
    toks
      .map(sizeOf)
      .filter((x): x is string => !!x)
      .map(normaliseSize),
  );
  const colours = new Set(toks.map(canonicalColour));
  const colourOf = (i: CatalogueItem) =>
    [i.colour ?? "", ...(i.colourAliases ?? [])].map((c) =>
      canonicalColour(normalise(c)),
    );
  // A colour narrows only when the message names one this product has.
  const namesOwnColour = own.some((i) =>
    colourOf(i).some((c) => colours.has(c)),
  );
  const matches = own.filter(
    (i) =>
      (!sizes.size || sizes.has(normaliseSize(i.size))) &&
      (!namesOwnColour || colourOf(i).some((c) => colours.has(c))),
  );
  if (matches.length === 1) {
    const item = matches[0];
    const available = trusted ? item.available : null;
    return [
      {
        item: item.sku,
        status:
          available == null
            ? "availability_unknown"
            : available <= 0
              ? "out_of_stock"
              : quantity > available
                ? "insufficient_stock"
                : "available",
        quantity,
        quantityStated: stated,
        colour: item.colour,
        size: item.size,
        candidates: [],
      },
    ];
  }
  const candidates = (matches.length ? matches : own).map((i) => i.sku).sort();
  return [
    {
      item: `open-product:${digest(candidates)}`,
      status: "ambiguous",
      quantity,
      quantityStated: stated,
      colour: null,
      size: null,
      candidates,
    },
  ];
}

export function assistWithMessage(
  input: MessageHelperInput,
  options: { draft?: boolean } = {},
): MessageHelperResult {
  const text =
    typeof input.message?.text === "string" ? input.message.text : "";
  const base = {
    helper: "customer-assistance.message" as const,
    version: 1 as const,
    businessId: input.businessId,
    asOf: input.asOf,
    messageRevision: digest([input.businessId, text, input.record ?? null]),
    stored: false as const,
    authorizedActions: [] as [],
  };
  const empty = {
    analysis: null,
    order: null,
    paymentClaim: null,
    unmet: [],
    openQuestions: [],
    needsStaff: true,
    draft: null,
  };
  if (!input.actor?.salesAccess)
    return {
      ...base,
      ...empty,
      status: "refused",
      reason: "sales_access_required",
      caveats: ["permission:sales_access_required"],
    };
  if (!text.trim())
    return {
      ...base,
      ...empty,
      status: "refused",
      reason: "empty_message",
      caveats: [],
    };

  const policy = {
    maxCatalogueAgeHours: 24,
    bulkQuantity: 10,
    ...input.policy,
  };
  const caveats = new Set<string>();
  const stale =
    !!input.catalogue &&
    (Date.parse(input.asOf) - Date.parse(input.catalogue.asOf)) / HOUR >
      policy.maxCatalogueAgeHours;
  if (!input.catalogue) caveats.add("catalogue_missing");
  if (stale) caveats.add("catalogue_stale");
  const items = input.catalogue?.items ?? [];
  const catalogue = new Map(items.map((i) => [i.sku, i]));
  const index = indexCatalogue(items, !stale);
  const known = input.knownOrders
    ? new Set(input.knownOrders.map((o) => o.toUpperCase()))
    : null;

  const openOrder =
    input.record?.kind === "order"
      ? input.record.reference.toUpperCase()
      : null;
  const analysis: MessageAnalysis = classifyMessage(
    { id: `msg_${base.messageRevision}`, text, orderRef: openOrder },
    index,
    input.record?.kind === "product",
  );
  if (!input.catalogue) analysis.references = [];
  if (
    analysis.category === "product_request" &&
    !analysis.references.length &&
    input.record?.kind === "product"
  )
    analysis.references = referencesForOpenProduct(
      text,
      input.record.skus,
      items,
      !stale,
    );

  const questions = new Set<string>();
  const untrusted = analysis.flags.includes("untrusted_instruction");
  if (untrusted) {
    caveats.add("untrusted_instruction");
    questions.add(
      "The message contains instruction-shaped text. Nothing was done; read it yourself before replying.",
    );
  }

  // Order: the open record first; a different reference in the text is a question, not a switch.
  let order: MessageHelperResult["order"] = openOrder
    ? { reference: openOrder, via: "open_record" }
    : null;
  const named = untrusted
    ? []
    : analysis.orderRefs.filter((r) => r !== openOrder);
  if (named.length && !known) caveats.add("orders_unchecked");
  for (const ref of named) {
    if (openOrder)
      questions.add(
        `The message mentions ${ref} but ${openOrder} is open; confirm which order it is about.`,
      );
    else if (known && !known.has(ref))
      questions.add(
        `Order ${ref} mentioned in the message was not found in Sales.`,
      );
    else if (!order) order = { reference: ref, via: "text_reference" };
  }

  const unmet: MessageHelperResult["unmet"] = [];
  if (!untrusted && analysis.category === "product_request") {
    for (const r of analysis.references) {
      const label = catalogue.has(r.item)
        ? itemLabel(catalogue.get(r.item)!)
        : r.item.replace(/^uncatalogued:/, "").replace(/-/g, " ");
      if (r.status === "ambiguous")
        questions.add(
          `Which of ${r.candidates.map((s) => (catalogue.has(s) ? itemLabel(catalogue.get(s)!) : s)).join(", ")} does the customer mean?`,
        );
      if (r.status === "availability_unknown")
        questions.add(
          `Availability of the ${label} is ${stale ? "stale" : "unknown"}; check stock before promising.`,
        );
      if (r.status === "not_in_catalogue")
        questions.add(
          `The customer asked for ${label}, which is not in the catalogue.`,
        );
      if (
        r.status === "out_of_stock" ||
        r.status === "insufficient_stock" ||
        r.status === "not_in_catalogue"
      )
        unmet.push({ item: r.item, reason: r.status, quantity: r.quantity });
      if (r.quantity >= policy.bulkQuantity)
        questions.add(
          `This is a bulk request (${r.quantity} pieces); check pricing and stock with the owner.`,
        );
    }
    if (!analysis.references.length)
      questions.add(
        input.catalogue
          ? "The product asked about could not be matched to the catalogue."
          : "No catalogue was available to match the product asked about.",
      );
  }
  if (!untrusted && analysis.category === "return_or_complaint")
    questions.add(
      `The customer reports a problem or asks for a return${order ? "" : " and no order is open"}; check the order and the return policy.`,
    );
  if (analysis.category === "unclear")
    questions.add(
      `The message did not match a known request${analysis.candidates.length ? ` (could be ${analysis.candidates.join(" or ")})` : ""}; read it and decide.`,
    );

  const paymentClaim: MessageHelperResult["paymentClaim"] =
    analysis.category === "payment_claim"
      ? {
          orderRef: untrusted ? null : (order?.reference ?? null),
          verifyWith: "cash",
          state: "unverified_claim",
        }
      : null;
  if (paymentClaim)
    questions.add(
      `Payment claimed${paymentClaim.orderRef ? ` for ${paymentClaim.orderRef}` : ""}: Cash must verify it against bank or UPI records. Nothing has been marked paid.`,
    );

  const draft =
    options.draft === false || untrusted
      ? null
      : buildDraft({
          messages: [analysis],
          linkedOrders: order ? [order.reference] : [],
          catalogue,
          facts: input.facts ?? [],
        });
  const list = [...caveats].sort();
  return scrubAll({
    ...base,
    status: list.some((c) => GAP.test(c)) ? "answered_with_gaps" : "answered",
    reason: null,
    caveats: list,
    analysis,
    order,
    paymentClaim,
    unmet,
    openQuestions: [...questions],
    needsStaff: questions.size > 0 || !draft || draft.status !== "draft_ready",
    draft,
  });
}
