import { formatStatusLabel } from "@/lib/os-format";
import type * as T from "@/lib/os-types";
import { getProductDisplayCode } from "@/lib/business-product-codes";

export type PassportLens = "purchase" | "production" | "sales" | "inventory" | "default";

export type PassportLensContext = {
  lens: PassportLens;
  label: string;
  title: string;
  question: string;
  status: string;
  primaryActionId: string | null;
  primaryAction: string | null;
  secondaryActions: string[];
  missingRequirements: string[];
  highlights: Array<{ label: string; value: string }>;
};

export type PassportLensOptions = {
  locationName?: string;
  quantity?: number;
  unit?: string;
  invoiceStatus?: string;
  activeJobLabel?: string;
  hasActiveJob?: boolean;
  hasOpenQc?: boolean;
  saleCount?: number;
  selectedCustomerId?: string | null;
};

export type PassportNextAction = {
  id: string;
  label: string;
  status: string;
  question: string;
  missingRequirements: string[];
};

export function getNextActionForPassport(
  lens: PassportLens,
  product: T.Product,
  currentVersion: T.ProductVersion | null,
  options: PassportLensOptions = {},
): PassportNextAction {
  const stage = currentVersion?.stage || product.status;
  const status = product.status;
  const invoiceStatus = options.invoiceStatus || "Invoice Pending";
  const hasInvoice = !["Invoice Pending", "pending", "pending_review", "Pending"].includes(invoiceStatus);
  const hasBarcode = Boolean(getProductDisplayCode(product));

  if (lens === "purchase") {
    if (!hasInvoice) {
      return {
        id: "add_purchase_invoice",
        label: "Add Purchase Invoice",
        status: "Invoice Pending",
        question: "Which supplier document proves this intake?",
        missingRequirements: ["Purchase invoice"],
      };
    }
    if (/review/i.test(invoiceStatus)) {
      return {
        id: "review_supplier_document",
        label: "Review Supplier Document",
        status: invoiceStatus,
        question: "Does the linked supplier document need correction?",
        missingRequirements: [],
      };
    }
    return {
      id: "view_supplier_documents",
      label: "View Purchase Documents",
      status: invoiceStatus,
      question: "What supplier documents are linked to this version?",
      missingRequirements: [],
    };
  }

  if (lens === "production") {
    if (options.hasOpenQc || /qc|correction/.test(`${stage} ${status}`)) {
      return {
        id: "correction",
        label: "Resolve QC / Correction",
        status: "QC / Correction",
        question: "What is wrong, who fixes it, and is it resolved?",
        missingRequirements: [],
      };
    }
    if (options.hasActiveJob || /work|karigar|tailor|dyer|finisher|production/.test(`${status} ${options.activeJobLabel || ""}`.toLowerCase())) {
      return {
        id: "receive",
        label: "Receive Work",
        status: "In Work",
        question: "Who has this, what are they doing, and when should it come back?",
        missingRequirements: [],
      };
    }
    if (["stitched_garment", "finished_good"].includes(stage) || status === "wip_received") {
      return {
        id: "finish",
        label: "Tag Finished Good",
        status: "Ready to Finish",
        question: "Is this ready to become sellable stock?",
        missingRequirements: currentVersion?.photo_url ? [] : ["Final photo"],
      };
    }
    return {
      id: "issue",
      label: "Add to Issue Slip",
      status: "Ready to Issue",
      question: "Is this item ready to move into work?",
      missingRequirements: hasBarcode ? [] : ["Item code"],
    };
  }

  if (lens === "sales") {
    if (stage === "sold" || status === "sold") {
      return {
        id: "view_sale",
        label: "View Sale",
        status: "Sold",
        question: "Which customer bought this item?",
        missingRequirements: [],
      };
    }
    if (options.selectedCustomerId) {
      return {
        id: "add_to_shortlist",
        label: "Add to Cart / Shortlist",
        status: "Customer Selected",
        question: "Does this fit the customer’s current shortlist?",
        missingRequirements: [],
      };
    }
    return {
      id: "open_sales",
      label: "Open Sales",
      status: "Ready to Sell",
      question: "Who is the customer, and what can be shown?",
      missingRequirements: ["Customer context"],
    };
  }

  if (lens === "inventory") {
    if (!hasBarcode) {
      return {
        id: "print_barcode",
        label: "Print / Create Barcode",
        status: "Barcode Needed",
        question: "How should this item be identified physically?",
        missingRequirements: ["Barcode"],
      };
    }
    return {
      id: "transfer",
      label: "Transfer",
      status: "In Stock",
      question: "Where is this item, and does it need to move?",
      missingRequirements: [],
    };
  }

  return {
    id: "open_passport",
    label: "Open Passport",
    status: formatStatusLabel(stage),
    question: "This is the item story.",
    missingRequirements: [],
  };
}

export function getPassportLensContext(
  lens: PassportLens,
  product: T.Product,
  currentVersion: T.ProductVersion | null,
  options: PassportLensOptions = {},
): PassportLensContext {
  const stage = formatStatusLabel(currentVersion?.stage || product.status);
  const quantity = options.quantity ?? currentVersion?.available_quantity ?? currentVersion?.quantity ?? 0;
  const unit = options.unit || currentVersion?.unit || "pcs";
  const locationName = options.locationName || "Location pending";
  const nextAction = getNextActionForPassport(lens, product, currentVersion, options);

  if (lens === "purchase") {
    return {
      lens,
      label: "Purchase",
      title: "Supplier documents",
      question: nextAction.question,
      status: nextAction.status,
      primaryActionId: nextAction.id,
      primaryAction: nextAction.label,
      secondaryActions: ["Add Purchase Invoice", "Add Purchase Return", "Print Barcode"],
      missingRequirements: nextAction.missingRequirements,
      highlights: [
        { label: "Current version", value: stage },
        { label: "Quantity", value: `${quantity} ${unit}` },
        { label: "Invoice", value: options.invoiceStatus || "Invoice Pending" },
      ],
    };
  }
  if (lens === "production") {
    return {
      lens,
      label: "Production",
      title: "Production checkpoint",
      question: options.activeJobLabel || nextAction.question,
      status: nextAction.status,
      primaryActionId: nextAction.id,
      primaryAction: nextAction.label,
      secondaryActions: ["Receive Work", "Tag Finished Good", "Transfer"],
      missingRequirements: nextAction.missingRequirements,
      highlights: [
        { label: "Stage", value: stage },
        { label: "Location", value: locationName },
        { label: "Available", value: `${quantity} ${unit}` },
      ],
    };
  }
  if (lens === "sales") {
    return {
      lens,
      label: "Sales",
      title: "Sales actions",
      question: nextAction.question,
      status: nextAction.status,
      primaryActionId: nextAction.id,
      primaryAction: nextAction.label,
      secondaryActions: ["Shown", "Liked / Rejected", "Return"],
      missingRequirements: nextAction.missingRequirements,
      highlights: [
        { label: "Stage", value: stage },
        { label: "Sales", value: String(options.saleCount || 0) },
        { label: "Location", value: locationName },
      ],
    };
  }
  if (lens === "inventory") {
    return {
      lens,
      label: "Inventory",
      title: "Stock view",
      question: nextAction.question,
      status: nextAction.status,
      primaryActionId: nextAction.id,
      primaryAction: nextAction.label,
      secondaryActions: ["Print Barcode", "View Movements"],
      missingRequirements: nextAction.missingRequirements,
      highlights: [
        { label: "Location", value: locationName },
        { label: "Quantity", value: `${quantity} ${unit}` },
        { label: "Code", value: getProductDisplayCode(product) },
      ],
    };
  }
  return {
    lens,
    label: "Passport",
    title: "Product Passport",
    question: nextAction.question,
    status: nextAction.status,
    primaryActionId: nextAction.id,
    primaryAction: null,
    secondaryActions: [],
    missingRequirements: nextAction.missingRequirements,
    highlights: [
      { label: "Stage", value: stage },
      { label: "Location", value: locationName },
      { label: "Quantity", value: `${quantity} ${unit}` },
    ],
  };
}
