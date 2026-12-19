/** Shared setup policy; labels and ledger suggestions never grant write authority. */
export const tallyMappingFields = [
  {
    kind: "sales_ledger",
    key: "default",
    label: "Sales account",
    names: ["Sales Accounts", "Sales Account", "Sales A/C"],
    group: "Sales Accounts",
  },
  {
    kind: "purchase_ledger",
    key: "default",
    label: "Purchase account",
    names: ["Purchase Accounts", "Purchase Account", "Purchase A/C"],
    group: "Purchase Accounts",
  },
  {
    kind: "gst_ledger",
    key: "output_cgst",
    label: "Output CGST",
    names: ["Output CGST"],
  },
  {
    kind: "gst_ledger",
    key: "output_sgst",
    label: "Output SGST",
    names: ["Output SGST"],
  },
  {
    kind: "gst_ledger",
    key: "output_igst",
    label: "Output IGST",
    names: ["Output IGST"],
  },
  {
    kind: "gst_ledger",
    key: "input_cgst",
    label: "Input CGST",
    names: ["Input CGST"],
  },
  {
    kind: "gst_ledger",
    key: "input_sgst",
    label: "Input SGST",
    names: ["Input SGST"],
  },
  {
    kind: "gst_ledger",
    key: "input_igst",
    label: "Input IGST",
    names: ["Input IGST"],
  },
  {
    kind: "gst_ledger",
    key: "round_off",
    label: "Round off",
    names: ["Round Off", "Roundoff"],
    optional: true,
  },
] as const;
export type TallyLedger = { name: string; parent?: string };
const normalize = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
export function suggestTallyMappings(
  ledgers: TallyLedger[],
  saved: { kind: string; local_key: string; remote_value: string }[],
) {
  return Object.fromEntries(
    tallyMappingFields.map((field) => {
      const key = `${field.kind}:${field.key}`;
      const prior = saved.find(
        (m) => m.kind === field.kind && m.local_key === field.key,
      )?.remote_value;
      if (prior && ledgers.some((l) => l.name === prior)) return [key, prior];
      const exact = ledgers.filter((l) =>
        field.names.some((n) => normalize(n) === normalize(l.name)),
      );
      const grouped =
        "group" in field
          ? ledgers.filter(
              (l) => normalize(l.parent || "") === normalize(field.group),
            )
          : [];
      // A tax rate suffix is intentionally not stripped: multiple GST ledgers need review.
      return [
        key,
        exact.length === 1
          ? exact[0].name
          : exact.length === 0 && grouped.length === 1
            ? grouped[0].name
            : "",
      ];
    }),
  );
}

export function resolvePairedStore(input: {
  bound?: string;
  location?: string;
  entities: string[];
}) {
  const { bound, location, entities } = input;
  if (
    (bound && !entities.includes(bound)) ||
    (location && !entities.includes(location)) ||
    (bound && location && bound !== location)
  )
    throw Error(
      "The paired store context has changed. Reconnect this computer from Threadflo settings.",
    );
  const entity =
    bound || location || (entities.length === 1 ? entities[0] : "");
  if (!entity)
    throw Error(
      "The paired store could not be determined. Open the intended store in Threadflo and reconnect this computer.",
    );
  return entity;
}

export const tallyPaymentMethods = ["Cash", "UPI", "Card", "Bank transfer"] as const;
