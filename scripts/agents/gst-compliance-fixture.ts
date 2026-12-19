/**
 * Synthetic GST & compliance snapshot. Every invoice tax snapshot is produced by
 * the reviewed calculator in lib/tax/gst.ts, so the fixture doubles as a parity
 * check. Names, GSTINs and amounts are fictional. Thresholds in `config` are
 * SYNTHETIC test values, not legal thresholds.
 *
 *   node --import tsx scripts/agents/gst-compliance-fixture.ts --write
 */
import { writeFileSync } from "node:fs";
import type { TaxProfile } from "../../lib/tax/classification";
import {
  calculateGst,
  type GstInput,
  type GstSnapshot,
} from "../../lib/tax/gst";
import { gstinCheckChar } from "../../lib/intelligence/gst-compliance/gstin";
import type {
  CreditNoteRecord,
  GstComplianceSnapshot,
  ReturnTaxSnapshot,
  SalesInvoiceRecord,
} from "../../lib/intelligence/gst-compliance/types";

export const FIXTURE_PATH =
  "fixtures/agents/gst-compliance/period-2026-11.json";
export const gstin = (state: string, pan: string) =>
  `${state}${pan}1Z${gstinCheckChar(`${state}${pan}1Z`)}`;
export const SELLER = gstin("27", "ZZZCZ0001Z");
export const BUYER_KA = gstin("29", "ZZZFZ0002Z");
const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const reviewed = {
  source: "manual",
  reference: "Fixture reviewed reference",
  evidence: "Fixture evidence",
  reviewedBy: "fixture-accountant",
  reviewedAt: "2025-09-20T10:00:00Z",
} as const;
export const KURTA: TaxProfile = {
  id: uuid(1),
  effectiveFrom: "2025-09-22",
  status: "approved",
  hsn: "620442",
  description: "Fictional woven kurta",
  category: "Kurta",
  form: "finished garment",
  construction: "woven",
  fibre: "cotton",
  rule: "apparel",
  treatment: "standard",
  ...reviewed,
};
export const FABRIC: TaxProfile = {
  id: uuid(2),
  effectiveFrom: "2025-09-22",
  status: "approved",
  hsn: "540752",
  description: "Fictional woven fabric",
  category: "Fabric",
  form: "fabric",
  construction: "woven",
  fibre: "polyester",
  rule: "fixed",
  treatment: "standard",
  rate: 5,
  ...reviewed,
};
export const STOLE_UNREVIEWED: TaxProfile = {
  ...FABRIC,
  id: uuid(3),
  hsn: "630790",
  description: "Fictional stole",
  category: "Stole",
  form: "accessory",
  status: "needs review",
};
const ITEM = { kurta: uuid(101), fabric: uuid(102), stole: uuid(103) };

export function snapshotFor(
  input: Omit<GstInput, "transaction" | "sellerGstin"> & {
    sellerGstin?: string;
  },
): GstSnapshot {
  const r = calculateGst({
    transaction: "sale",
    sellerGstin: SELLER,
    ...input,
  });
  if (!r.snapshot)
    throw Error(`Fixture invoice failed: ${r.issues.join("; ")}`);
  return r.snapshot;
}

type LineSpec = {
  id: string;
  item: keyof typeof ITEM;
  qty: number;
  unit: string;
  price: number;
  profile: TaxProfile;
};
export function invoice(
  id: string,
  serial: number,
  date: string,
  spec: {
    lines: LineSpec[];
    pos: string;
    gstin?: string;
    inclusive?: boolean;
    mode: "delivery" | "pickup";
    moving: boolean | null;
    eway?: string;
  },
): SalesInvoiceRecord {
  const taxSnapshot = snapshotFor({
    date,
    inclusive: spec.inclusive ?? false,
    recipientGstin: spec.gstin,
    placeOfSupply: spec.pos,
    lines: spec.lines.map((l) => ({
      id: l.id,
      name: l.id,
      quantity: l.qty,
      unit: l.unit,
      unitPrice: l.price,
      profile: l.profile,
    })),
  });
  return {
    id,
    number: `TF/2627/${String(serial).padStart(7, "0")}`,
    date,
    status: "issued",
    issuedAt: `${date}T12:00:00Z`,
    buyerRegistration: spec.gstin ? "Registered" : "Unregistered",
    supply:
      spec.mode === "delivery"
        ? { mode: "delivery", deliveryState: spec.pos, structure: "single" }
        : { mode: "pickup", structure: "single" },
    movement: { moving: spec.moving },
    lines: spec.lines.map((l) => ({
      lineId: l.id,
      itemMasterId: ITEM[l.item],
      quantity: l.qty,
      unit: l.unit,
    })),
    taxSnapshot,
    irnEvidence: null,
    ewayEvidence: spec.eway ? { number: spec.eway, generatedOn: date } : null,
  };
}

/** Full-line return using the migration 087 allocation (whole quantity returned). */
export function fullReturn(
  inv: SalesInvoiceRecord,
  lineId: string,
): ReturnTaxSnapshot {
  const l = inv.taxSnapshot!.lines.find((x) => x.id === lineId)!;
  return {
    taxable: l.taxable,
    cgst: l.cgst,
    sgst: l.sgst,
    utgst: l.utgst,
    igst: l.igst,
    reverseCharge: l.reverseCharge,
    hsn: l.hsn,
    rate: l.rate,
    profileId: l.profileId,
    originalLineId: l.id,
    originalInvoice: inv.number,
    originalVersion: inv.taxSnapshot!.version,
    amount: l.amount,
    roundOff: 0,
  };
}

export function buildFixture(): GstComplianceSnapshot {
  const inv1 = invoice("inv-101", 101, "2026-11-03", {
    gstin: BUYER_KA,
    pos: "29",
    mode: "delivery",
    moving: true,
    lines: [
      {
        id: "inv-101-l1",
        item: "kurta",
        qty: 2,
        unit: "pcs",
        price: 2000,
        profile: KURTA,
      },
      {
        id: "inv-101-l2",
        item: "fabric",
        qty: 10,
        unit: "m",
        price: 300,
        profile: FABRIC,
      },
    ],
  });
  const inv2 = invoice("inv-102", 102, "2026-11-05", {
    pos: "27",
    mode: "pickup",
    moving: false,
    lines: [
      {
        id: "inv-102-l1",
        item: "kurta",
        qty: 1,
        unit: "pcs",
        price: 4000,
        profile: KURTA,
      },
    ],
  });
  const inv3 = invoice("inv-103", 103, "2026-11-09", {
    pos: "29",
    mode: "delivery",
    moving: true,
    inclusive: true,
    lines: [
      {
        id: "inv-103-l1",
        item: "kurta",
        qty: 1,
        unit: "pcs",
        price: 2400,
        profile: KURTA,
      },
    ],
  });
  const inv4 = invoice("inv-104", 104, "2026-11-12", {
    pos: "29",
    mode: "delivery",
    moving: true,
    eway: "000000000001",
    lines: [
      {
        id: "inv-104-l1",
        item: "kurta",
        qty: 20,
        unit: "pcs",
        price: 3000,
        profile: KURTA,
      },
    ],
  });
  const inv5: SalesInvoiceRecord = {
    ...invoice("inv-105", 105, "2026-11-20", {
      pos: "27",
      mode: "pickup",
      moving: false,
      lines: [
        {
          id: "inv-105-l1",
          item: "fabric",
          qty: 2,
          unit: "m",
          price: 300,
          profile: FABRIC,
        },
      ],
    }),
    status: "cancelled",
  };
  const cn1: CreditNoteRecord = {
    id: "cn-1",
    number: "CN/2627/0001",
    date: "2026-11-25",
    status: "issued",
    originalInvoiceId: "inv-102",
    lines: [
      {
        resolutionId: "ret-1",
        quantity: 1,
        unit: "pcs",
        taxSnapshot: fullReturn(inv2, "inv-102-l1"),
      },
    ],
  };
  const issued = [inv1, inv2, inv3, inv4];
  const rateRows = (inv: SalesInvoiceRecord) => {
    const m = new Map<
      number,
      { rate: number; taxablePaise: number; taxPaise: number }
    >();
    for (const l of inv.taxSnapshot!.lines) {
      const r = m.get(l.rate) ?? { rate: l.rate, taxablePaise: 0, taxPaise: 0 };
      r.taxablePaise += l.taxable;
      r.taxPaise += l.cgst + l.sgst + l.utgst + l.igst;
      m.set(l.rate, r);
    }
    return [...m.values()];
  };
  const ret = cn1.lines[0].taxSnapshot!;
  return {
    asOf: "2026-12-10",
    period: { from: "2026-11-01", to: "2026-11-30" },
    seller: {
      gstin: SELLER,
      registration: {
        gstin: SELLER,
        reviewedOn: "2026-10-01",
        kind: "regular",
        reportingAatoCrore: 3,
        turnoverByYear: Object.fromEntries(
          Array.from({ length: 9 }, (_, i) => [String(2017 + i), 3]),
        ),
      },
    },
    config: {
      b2clThreshold: {
        invoiceValuePaise: 5_000_000,
        source: "SYNTHETIC fixture value - not a legal threshold",
        effectiveFrom: "2017-07-01",
      },
      hsnDigits: {
        aatoAboveCrore: 5,
        digitsAbove: 6,
        digitsAtOrBelow: 6,
        source: "SYNTHETIC fixture value - not a legal rule",
      },
    },
    profiles: [
      {
        id: KURTA.id,
        itemMasterId: ITEM.kurta,
        effectiveFrom: KURTA.effectiveFrom,
        createdAt: "2025-09-20T10:00:00Z",
        profile: KURTA,
      },
      {
        id: FABRIC.id,
        itemMasterId: ITEM.fabric,
        effectiveFrom: FABRIC.effectiveFrom,
        createdAt: "2025-09-20T10:00:00Z",
        profile: FABRIC,
      },
      {
        id: STOLE_UNREVIEWED.id,
        itemMasterId: ITEM.stole,
        effectiveFrom: STOLE_UNREVIEWED.effectiveFrom,
        createdAt: "2025-09-20T10:00:00Z",
        profile: STOLE_UNREVIEWED,
      },
    ],
    invoices: [...issued, inv5],
    creditNotes: [cn1],
    tally: {
      exportedAt: "2026-12-05T09:00:00Z",
      company: "Fixture Company (synthetic)",
      vouchers: [
        ...issued.map((inv) => ({
          voucherNumber: inv.number,
          voucherType: "Sales" as const,
          date: inv.date,
          totalPaise: inv.taxSnapshot!.totals.payable,
          byRate: rateRows(inv),
        })),
        {
          voucherNumber: cn1.number,
          voucherType: "Credit Note" as const,
          date: cn1.date,
          totalPaise: ret.amount,
          byRate: [
            {
              rate: ret.rate,
              taxablePaise: ret.taxable,
              taxPaise: ret.cgst + ret.sgst + ret.igst + ret.utgst,
            },
          ],
        },
      ],
    },
  };
}

if (process.argv.includes("--write"))
  writeFileSync(FIXTURE_PATH, `${JSON.stringify(buildFixture(), null, 2)}\n`);
