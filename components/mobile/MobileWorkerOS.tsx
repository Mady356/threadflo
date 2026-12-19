"use client";

import { businessDaysFromToday, businessToday } from "@/lib/threadflo/business-calendar";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeftRight,
  ArrowLeft,
  Bell,
  Box,
  ChartNoAxesCombined,
  ChevronRight,
  Home,
  ScanLine,
  Users,
  ExternalLink,
  ClipboardCheck,
  ClipboardList,
  Clock3,
  Ellipsis,
  ReceiptText,
  RotateCcw,
  ShoppingBag,
  UserRound,
} from "lucide-react";
import { useAuth } from "@/lib/auth";
import { allowedOSForms, OS_MASTER_SECTIONS } from "@/lib/os-platform";
import { getFunctionAccessForPerson } from "@/lib/person-layout";
import { findItemByCode, resolveItem, searchItems, type MobileResolvedItem } from "@/lib/mobile/resolve-item";
import { createMobileScanner } from "@/lib/mobile/scanner";
import { useOSStore } from "@/lib/os-store";
import { getItemGstRate } from "@/lib/worker-item-details";
import { InvoicePurchase } from "@/components/vision/InvoicePurchase";
import { useInvoiceDraft } from "@/components/vision/useInvoiceDraft";
import { ProductPhoto } from "@/components/vision/ProductPhoto";
import { JobReceivePhoto, type ReceivePhoto } from "@/components/vision/JobReceivePhoto";
import {
  MobileAmountSummary,
  MobileBottomSheet,
  MobileEntityPicker,
  MobileField,
  MobileFormHeader,
  MobileFormSection,
  MobileFormShell,
  MobileInput,
  MobileItemCard,
  MobileLineItemCard,
  MobilePrimaryButton,
  MobileQtyStepper,
  MobileReviewScreen,
  MobileScanInput,
  MobileScanSearchBar,
  MobileSecondaryButton,
  MobileStatusBanner,
  MobileStatusSelector,
  MobileStickyFooter,
  MobileSuccessScreen,
} from "@/components/mobile/mobile-ui";

export type MobileDockForm =
  | "purchase_entry"
  | "purchase_return"
  | "job_issue"
  | "job_receive"
  | "godown_transfer"
  | "sales_invoice"
  | "sales_return";

type MobileSection = "purchase" | "production" | "sales" | "inventory" | "customers" | "suppliers" | "reports";
type MobileScreen = "home" | "scan" | "recent" | "notifications" | "more" | MobileSection | MobileDockForm;

const SECTIONS: Array<{ id: MobileSection; label: string; Icon: typeof Home }> = [
  { id: "purchase", label: "Purchase", Icon: ReceiptText },
  { id: "production", label: "Production", Icon: ClipboardList },
  { id: "sales", label: "Sales", Icon: ShoppingBag },
  { id: "inventory", label: "Inventory", Icon: Box },
  { id: "customers", label: "Customers", Icon: UserRound },
  { id: "suppliers", label: "Suppliers", Icon: Users },
  { id: "reports", label: "Reports", Icon: ChartNoAxesCombined },
];
const FORM_SECTION: Record<MobileDockForm, MobileSection> = {
  purchase_entry: "purchase", purchase_return: "purchase", job_issue: "production",
  job_receive: "production", godown_transfer: "inventory", sales_invoice: "sales", sales_return: "sales",
};

type TransferLine = {
  id: string;
  resolved: MobileResolvedItem;
  quantity: number;
};

type SaleLine = {
  id: string;
  resolved: MobileResolvedItem;
  quantity: number;
  rate: number;
};

type PurchaseLine = {
  id: string;
  resolved: MobileResolvedItem | null;
  rawName: string;
  supplierCode: string;
  quantity: number;
  rate: number;
  unit: string;
  linked: boolean;
};

type RecentEntry = {
  id: string;
  kind: MobileDockForm | "scan";
  title: string;
  subtitle: string;
  status: "draft" | "submitted" | "failed";
  at: number;
};

const PRIMARY_DOCK: Array<{ form: MobileDockForm; label: string; Icon: typeof ReceiptText }> = [
  { form: "purchase_entry", label: "Purchase Entry", Icon: ReceiptText },
  { form: "job_issue", label: "Job Issue", Icon: ClipboardList },
  { form: "job_receive", label: "Job Receive", Icon: ClipboardCheck },
  { form: "godown_transfer", label: "Godown Transfer", Icon: ArrowLeftRight },
  { form: "sales_invoice", label: "Sales Invoice (POS)", Icon: ShoppingBag },
];

const MORE_DOCK: Array<{ form: MobileDockForm; label: string; Icon: typeof ReceiptText }> = [
  { form: "purchase_return", label: "Purchase Return", Icon: RotateCcw },
  { form: "sales_return", label: "Sales Return", Icon: RotateCcw },
];

const ALL_DOCK = [...PRIMARY_DOCK, ...MORE_DOCK];

const RECENT_KEY = "satvaseekr-mobile-recent";
const WORKER_TYPES = new Set(["karigar", "tailor", "dyer", "finisher", "embroiderer", "jobber", "external_workshop"]);

function formatMoney(n: number) {
  return `₹${Math.round(n).toLocaleString("en-IN")}`;
}

function locationName(locations: Array<{ id: string; name: string }>, id: string | null | undefined) {
  if (!id) return "Unknown location";
  return locations.find((l) => l.id === id)?.name || "Unknown location";
}

function readRecent(): RecentEntry[] {
  try {
    const raw = window.localStorage.getItem(RECENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as RecentEntry[];
    return Array.isArray(parsed) ? parsed.slice(0, 40) : [];
  } catch {
    return [];
  }
}

function writeRecent(entries: RecentEntry[]) {
  try {
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(entries.slice(0, 40)));
  } catch {
    // ignore
  }
}

function relativeTime(at: number) {
  const mins = Math.max(0, Math.round((Date.now() - at) / 60000));
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

export function MobileWorkerOS({ framed = false }: { framed?: boolean }) {
  const store = useOSStore();
  const auth = useAuth();
  const person = store.personForUser(store.activeUser.id);
  const permissionRecord = store.entityAccess.find((entry) => entry.user_id === store.activeUser.id && entry.company_entity_id === store.activeEntityId);
  const functions = person ? getFunctionAccessForPerson(person, permissionRecord) : [];
  const availablePaths = new Set(["/my-work", "/master", "/settings"]);
  allowedOSForms(functions).filter((form) => form.status === "available").forEach((form) => availablePaths.add(`/${form.href.split("?")[0].split("/").filter(Boolean)[0]}`));
  OS_MASTER_SECTIONS.filter((section) => section.status === "available" && section.requiredFunctions.some((key) => functions.includes(key))).forEach((section) => availablePaths.add(`/${section.href.split("?")[0].split("/").filter(Boolean)[0]}`));
  if (functions.includes("view_person_passport") || functions.includes("view_external_worker_ledger")) availablePaths.add("/profiles");
  const scanner = useMemo(() => createMobileScanner(), []);

  const [screen, setScreen] = useState<MobileScreen>("home");
  const [scanCode, setScanCode] = useState("");
  const [scanResult, setScanResult] = useState<MobileResolvedItem | null>(null);
  const [scanMatches, setScanMatches] = useState<MobileResolvedItem[]>([]);
  const [status, setStatus] = useState<{ tone: "info" | "error" | "success"; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [recent, setRecent] = useState<RecentEntry[]>([]);

  const [profileOpen, setProfileOpen] = useState(false);

  // Transfer state (batch context retained)
  const [transferDestId, setTransferDestId] = useState(store.locations[1]?.id || store.locations[0]?.id || "");
  const [transferLines, setTransferLines] = useState<TransferLine[]>([]);
  const [transferStep, setTransferStep] = useState<"setup" | "scan" | "review" | "done">("setup");
  const [transferScan, setTransferScan] = useState("");
  const [pendingTransferQty, setPendingTransferQty] = useState(1);
  const [pendingTransferItem, setPendingTransferItem] = useState<MobileResolvedItem | null>(null);

  // Job issue (retain worker)
  const [issueWorkerId, setIssueWorkerId] = useState(
    store.parties.find((p) => WORKER_TYPES.has(String(p.party_type)))?.id || "",
  );
  const [issueWorkType, setIssueWorkType] = useState("embroidery");
  const [issueDue, setIssueDue] = useState(businessDaysFromToday(3));
  const [issueItem, setIssueItem] = useState<MobileResolvedItem | null>(null);
  const [issueQty, setIssueQty] = useState(1);
  const [issueRate, setIssueRate] = useState(0);
  const [issueScan, setIssueScan] = useState("");
  const [issueDone, setIssueDone] = useState<{ title: string; detail: string } | null>(null);

  // Job receive
  const [receiveScan, setReceiveScan] = useState("");
  const [receiveSlipId, setReceiveSlipId] = useState("");
  const [receiveQty, setReceiveQty] = useState(1);
  const [receiveResult, setReceiveResult] = useState("accepted");
  const [receiveDone, setReceiveDone] = useState<{ title: string; detail: string; rework?: boolean } | null>(null);
  const [receivePhoto, setReceivePhoto] = useState<ReceivePhoto | null>(null);
  const [receivePhotoBusy, setReceivePhotoBusy] = useState(false);

  // Sale POS
  const [saleCustomerName, setSaleCustomerName] = useState("Walk-in");
  const [saleCustomerPhone, setSaleCustomerPhone] = useState("");
  const [saleLines, setSaleLines] = useState<SaleLine[]>([]);
  const [saleScan, setSaleScan] = useState("");
  const [salePayment, setSalePayment] = useState("cash");
  const [saleStep, setSaleStep] = useState<"cart" | "review" | "done">("cart");
  const [saleDiscount, setSaleDiscount] = useState(0);
  const [quickCustomerOpen, setQuickCustomerOpen] = useState(false);

  // Purchase
  const [invoiceDraft, setInvoiceDraft] = useInvoiceDraft();
  const [manualPurchase, setManualPurchase] = useState(false);
  const [purchaseSupplierId, setPurchaseSupplierId] = useState(
    store.parties.find((p) => p.party_type === "supplier")?.id || "",
  );
  const [purchaseInvoiceNo, setPurchaseInvoiceNo] = useState("");
  const [purchaseLines, setPurchaseLines] = useState<PurchaseLine[]>([]);
  const [purchaseScan, setPurchaseScan] = useState("");
  const [purchaseStep, setPurchaseStep] = useState<"supplier" | "items" | "review" | "done">("supplier");
  const [createItemOpen, setCreateItemOpen] = useState(false);
  const [newItemName, setNewItemName] = useState("");
  const [quickSupplierOpen, setQuickSupplierOpen] = useState(false);
  const [newSupplierName, setNewSupplierName] = useState("");

  // Returns
  const [returnScan, setReturnScan] = useState("");
  const [returnItem, setReturnItem] = useState<MobileResolvedItem | null>(null);
  const [returnQty, setReturnQty] = useState(1);
  const [returnReason, setReturnReason] = useState("Defective");
  const [returnCondition, setReturnCondition] = useState("saleable");
  const [returnDone, setReturnDone] = useState<string | null>(null);

  const submitLock = useRef(false);
  const mainRef = useRef<HTMLElement>(null);

  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 });
  }, [screen]);

  useEffect(() => {
    setRecent(readRecent());
  }, []);

  const pushRecent = useCallback((entry: Omit<RecentEntry, "id" | "at">) => {
    const next: RecentEntry = { ...entry, id: `r-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, at: Date.now() };
    setRecent((current) => {
      const merged = [next, ...current].slice(0, 40);
      writeRecent(merged);
      return merged;
    });
  }, []);

  const draftForms = useMemo(() => {
    const drafts = new Set<MobileDockForm>();
    if (transferLines.length || transferStep === "scan" || transferStep === "review") drafts.add("godown_transfer");
    if (issueItem) drafts.add("job_issue");
    if (saleLines.length) drafts.add("sales_invoice");
    if (purchaseLines.length) drafts.add("purchase_entry");
    if (returnItem && screen === "purchase_return") drafts.add("purchase_return");
    if (returnItem && screen === "sales_return") drafts.add("sales_return");
    return drafts;
  }, [transferLines.length, transferStep, issueItem, saleLines.length, purchaseLines.length, returnItem, screen]);

  const openForm = (form: MobileDockForm) => {
    if (draftForms.has(screen as MobileDockForm) && screen !== form && screen !== "home" && screen !== "scan" && screen !== "recent") {
      // Preserve drafts silently — switching keeps in-memory state.
    }
    setStatus(null);
    setScreen(form);
    if (form === "godown_transfer" && transferStep === "done") setTransferStep("setup");
    if (form === "sales_invoice" && saleStep === "done") setSaleStep("cart");
    if (form === "purchase_entry" && purchaseStep === "done") setPurchaseStep("supplier");
    if (form === "job_issue") setIssueDone(null);
    if (form === "job_receive") setReceiveDone(null);
    if (form === "purchase_return" || form === "sales_return") setReturnDone(null);
  };

  const resolveFromCode = (code: string) => {
    const scan = scanner.handleScannedCode(code);
    if (!scan) return null;
    return findItemByCode(store.itemMasters, store.products, scan.code);
  };

  const runTopScan = () => {
    const exact = resolveFromCode(scanCode);
    if (exact) {
      setScanResult(exact);
      setScanMatches([]);
      setScreen("scan");
      pushRecent({
        kind: "scan",
        title: exact.item.item_name,
        subtitle: exact.code,
        status: "submitted",
      });
      setStatus({ tone: "success", text: "Item found" });
      window.setTimeout(() => setStatus(null), 1200);
      return;
    }
    const matches = searchItems(store.itemMasters, store.products, scanCode);
    setScanMatches(matches);
    setScanResult(null);
    setScreen("scan");
    setStatus(matches.length ? { tone: "info", text: "Select a matching item." } : { tone: "error", text: "No item found." });
  };

  const attemptCameraScan = async () => {
    const result = await scanner.scanCode();
    if (result?.code) {
      setScanCode(result.code);
      const exact = resolveFromCode(result.code);
      if (exact) {
        setScanResult(exact);
        setScanMatches([]);
        setScreen("scan");
        setStatus({ tone: "success", text: "Item found" });
        window.setTimeout(() => setStatus(null), 1200);
        return;
      }
    }
    setStatus({ tone: "info", text: "Camera scan unavailable — enter a code instead." });
    window.setTimeout(() => setStatus(null), 2800);
  };

  // —— Transfer ——
  const addTransferPending = () => {
    if (!pendingTransferItem) return;
    if (!pendingTransferItem.product) {
      setStatus({ tone: "error", text: "This item has no stock record yet." });
      return;
    }
    const existing = transferLines.find((l) => l.resolved.product?.id === pendingTransferItem.product?.id);
    if (existing) {
      setTransferLines((lines) =>
        lines.map((l) => (l.id === existing.id ? { ...l, quantity: l.quantity + pendingTransferQty } : l)),
      );
    } else {
      setTransferLines((lines) => [
        ...lines,
        { id: `tl-${Date.now()}`, resolved: pendingTransferItem, quantity: pendingTransferQty },
      ]);
    }
    setPendingTransferItem(null);
    setPendingTransferQty(1);
    setTransferScan("");
    setStatus({ tone: "success", text: "Added. Scanner ready for next item." });
  };

  const onTransferScan = () => {
    const exact = resolveFromCode(transferScan);
    if (!exact) {
      setStatus({ tone: "error", text: "Item not found." });
      return;
    }
    setPendingTransferItem(exact);
    setPendingTransferQty(1);
    setStatus(null);
  };

  const submitTransfer = async () => {
    if (submitLock.current || saving) return;
    if (!transferDestId) {
      setStatus({ tone: "error", text: "Choose a destination." });
      return;
    }
    if (!transferLines.length) {
      setStatus({ tone: "error", text: "Add at least one item." });
      return;
    }
    submitLock.current = true;
    setSaving(true);
    try {
      for (const line of transferLines) {
        await store.submitOperationalForm("godown_transfer", {
          item_code: line.resolved.code || line.resolved.product!.id,
          from_location_id: line.resolved.locationId || null,
          to_location_id: transferDestId,
          quantity: line.quantity,
          reason: "Mobile godown transfer",
        });
      }
      const dest = locationName(store.locations, transferDestId);
      pushRecent({
        kind: "godown_transfer",
        title: "Godown Transfer",
        subtitle: `${transferLines.length} items → ${dest}`,
        status: "submitted",
      });
      setTransferStep("done");
      setStatus(null);
    } catch (error) {
      setStatus({ tone: "error", text: error instanceof Error ? error.message : "Transfer failed. Your list is kept." });
      pushRecent({
        kind: "godown_transfer",
        title: "Godown Transfer",
        subtitle: "Failed — retry from Transfer",
        status: "failed",
      });
    } finally {
      setSaving(false);
      submitLock.current = false;
    }
  };

  // —— Job Issue ——
  const onIssueScan = () => {
    const exact = resolveFromCode(issueScan);
    if (!exact) {
      setStatus({ tone: "error", text: "Item not found." });
      return;
    }
    setIssueItem(exact);
    setIssueQty(1);
    setIssueRate(Number(exact.item.default_rate || exact.item.last_purchase_rate || 0));
    setIssueScan("");
    setStatus(null);
  };

  const submitJobIssue = async () => {
    if (submitLock.current || saving) return;
    if (!issueWorkerId) {
      setStatus({ tone: "error", text: "Select a worker." });
      return;
    }
    if (!issueItem?.product) {
      setStatus({ tone: "error", text: "Scan an item with stock first." });
      return;
    }
    submitLock.current = true;
    setSaving(true);
    try {
      await store.submitOperationalForm("job_issue", {
        party_id: issueWorkerId,
        stage: "karigar_work",
        work_type: issueWorkType,
        expected_return_date: issueDue,
        instructions: "Mobile job issue",
        lines: [{ item_code: issueItem.code, quantity: issueQty, unit: issueItem.unit, rate: issueRate }],
      });
      const worker = store.parties.find((p) => p.id === issueWorkerId)?.name || "Worker";
      const detail = `${issueItem.item.item_name} · ${worker} · Due ${issueDue}`;
      setIssueDone({ title: "Item issued", detail });
      pushRecent({ kind: "job_issue", title: "Job Issue", subtitle: detail, status: "submitted" });
      setIssueItem(null);
      setStatus(null);
    } catch (error) {
      setStatus({ tone: "error", text: error instanceof Error ? error.message : "Issue failed. Data kept." });
    } finally {
      setSaving(false);
      submitLock.current = false;
    }
  };

  // —— Job Receive ——
  const openSlips = useMemo(() => store.jobIssueSlips.slice(0, 40), [store.jobIssueSlips]);

  const onReceiveScan = () => {
    const exact = resolveFromCode(receiveScan);
    if (!exact) {
      setStatus({ tone: "error", text: "Item not found." });
      return;
    }
    const productId = exact.product?.id;
    const line = productId
      ? store.jobIssueLineItems.find((entry) => entry.product_passport_id === productId)
      : null;
    const slipFromLine = line
      ? store.jobIssueSlips.find((s) => s.job_id === line.job_issue_id || s.id === line.job_issue_id)
      : null;
    const slipFromProduct = productId
      ? store.jobIssueSlips.find((s) => s.product_id === productId)
      : null;
    const slip = slipFromLine || slipFromProduct || openSlips[0];
    if (slip) setReceiveSlipId(slip.id);
    setReceiveQty(1);
    setStatus({ tone: "info", text: `Found ${exact.item.item_name}` });
  };

  const submitJobReceive = async () => {
    if (submitLock.current || saving) return;
    if (!receiveSlipId) {
      setStatus({ tone: "error", text: "Select or scan an issued item." });
      return;
    }
    const slip = store.jobIssueSlips.find((s) => s.id === receiveSlipId);
    submitLock.current = true;
    setSaving(true);
    try {
      const rejected = receiveResult === "rework" ? receiveQty : 0;
      const accepted = receiveResult === "rework" ? 0 : receiveQty;
      await store.submitOperationalForm("job_receive", {
        issue_slip_id: receiveSlipId,
        output_title: slip?.slip_number || "Received item",
        output_category: "Production",
        received_location_id: store.locations[0]?.id || "",
        quantity_received: accepted || receiveQty,
        quantity_rejected: rejected,
        karigar_quoted_rate: 0,
        owner_agreed_rate: 0,
        quality_status: receiveResult === "accepted" ? "received" : receiveResult === "rework" ? "rework" : "partial",
        notes: "Received from mobile Worker OS",
        returned_product_media: receivePhoto,
      });
      const rework = receiveResult === "rework";
      setReceiveDone({
        title: rework ? "Needs rework" : "Item received",
        detail: slip ? `Slip ${slip.slip_number}` : "Receive posted",
        rework,
      });
      pushRecent({ kind: "job_receive", title: "Job Receive", subtitle: slip?.slip_number || "Received", status: "submitted" });
      setReceivePhoto(null);
      setStatus(null);
    } catch (error) {
      setStatus({ tone: "error", text: error instanceof Error ? error.message : "Receive failed. Data kept." });
    } finally {
      setSaving(false);
      submitLock.current = false;
    }
  };

  // —— Sale ——
  const onSaleScan = () => {
    const exact = resolveFromCode(saleScan);
    if (!exact?.product) {
      setStatus({ tone: "error", text: exact ? "No stock record for this item." : "Item not found." });
      return;
    }
    const rate = Number(exact.item.sale_rate || exact.item.retail_rate || exact.item.default_rate || 0);
    const existing = saleLines.find((l) => l.resolved.product?.id === exact.product?.id);
    if (existing) {
      setSaleLines((lines) => lines.map((l) => (l.id === existing.id ? { ...l, quantity: l.quantity + 1 } : l)));
    } else {
      setSaleLines((lines) => [...lines, { id: `sl-${Date.now()}`, resolved: exact, quantity: 1, rate }]);
    }
    setSaleScan("");
    setStatus({ tone: "success", text: "Added to cart." });
  };

  const saleSubtotal = saleLines.reduce((sum, line) => sum + line.quantity * line.rate, 0);
  const saleGst = saleLines.reduce((sum, line) => {
    const gst = Number(getItemGstRate(line.resolved.item) || 0);
    return sum + (line.quantity * line.rate * gst) / 100;
  }, 0);
  const saleTotal = Math.max(0, saleSubtotal - saleDiscount + saleGst);

  const submitSale = async () => {
    if (submitLock.current || saving) return;
    if (!saleLines.length) {
      setStatus({ tone: "error", text: "Scan at least one product." });
      return;
    }
    submitLock.current = true;
    setSaving(true);
    try {
      if (saleCustomerPhone.trim() || (saleCustomerName && saleCustomerName !== "Walk-in")) {
        store.createCustomer({ name: saleCustomerName || "Walk-in", phone: saleCustomerPhone || undefined, status: saleCustomerPhone ? "active" : "walk_in" });
      }
      await store.submitOperationalForm("sales_invoice", {
        customer_name: saleCustomerName || "Walk-in customer",
        customer_phone: saleCustomerPhone,
        sale_channel: "retail",
        lines: saleLines.map((line) => ({
          product_id: line.resolved.product!.id,
          quantity: line.quantity,
          rate: line.rate,
          discount: 0,
          gst_rate: Number(getItemGstRate(line.resolved.item) || 0),
        })),
        payment_amount: saleTotal,
        payment_mode: salePayment,
        notes: "Posted from mobile Sales",
      });
      pushRecent({
        kind: "sales_invoice",
        title: "Sale",
        subtitle: `${saleLines.length} items · ${formatMoney(saleTotal)}`,
        status: "submitted",
      });
      setSaleStep("done");
      setStatus(null);
    } catch (error) {
      setStatus({ tone: "error", text: error instanceof Error ? error.message : "Sale failed. Cart kept." });
    } finally {
      setSaving(false);
      submitLock.current = false;
    }
  };

  // —— Purchase ——
  const onPurchaseScan = () => {
    const exact = resolveFromCode(purchaseScan);
    if (exact) {
      setPurchaseLines((lines) => [
        ...lines,
        {
          id: `pl-${Date.now()}`,
          resolved: exact,
          rawName: exact.item.item_name,
          supplierCode: exact.item.supplier_item_code || "",
          quantity: 1,
          rate: Number(exact.item.last_purchase_rate || exact.item.default_rate || 0),
          unit: exact.unit,
          linked: true,
        },
      ]);
      setPurchaseScan("");
      setStatus({ tone: "success", text: "Item linked." });
      return;
    }
    setNewItemName(purchaseScan.trim());
    setCreateItemOpen(true);
  };

  const createInlineItem = () => {
    const name = newItemName.trim() || purchaseScan.trim();
    if (!name) return;
    const created = store.createItemMaster({
      item_name: name,
      supplier_id: purchaseSupplierId || null,
      supplier_item_code: purchaseScan.trim() || null,
      category: "Uncategorised",
      item_type: "Raw",
      inventory_class: "raw",
      default_unit: "pcs",
      current_stock_quantity: 0,
    });
    if (created) {
      const resolved = resolveItem(created, store.products);
      setPurchaseLines((lines) => [
        ...lines,
        {
          id: `pl-${Date.now()}`,
          resolved,
          rawName: created.item_name,
          supplierCode: created.supplier_item_code || purchaseScan.trim(),
          quantity: 1,
          rate: 0,
          unit: "pcs",
          linked: Boolean(resolved.product),
        },
      ]);
    }
    setCreateItemOpen(false);
    setPurchaseScan("");
    setNewItemName("");
  };

  const createInlineSupplier = () => {
    const name = newSupplierName.trim();
    if (!name) return;
    const party = store.createExternalParty({ name, party_type: "supplier", phone: null, notes: "" });
    if (party) {
      setPurchaseSupplierId(party.id);
      setQuickSupplierOpen(false);
      setNewSupplierName("");
    }
  };

  const submitPurchase = async () => {
    if (submitLock.current || saving) return;
    if (!purchaseSupplierId) {
      setStatus({ tone: "error", text: "Select a supplier." });
      return;
    }
    const lines = purchaseLines.filter((l) => l.resolved?.product);
    if (!lines.length) {
      setStatus({ tone: "error", text: "Add at least one linked item." });
      return;
    }
    submitLock.current = true;
    setSaving(true);
    try {
      await store.submitOperationalForm("purchase_entry", {
        supplier_id: purchaseSupplierId,
        invoice_number: purchaseInvoiceNo || `MOB-${Date.now()}`,
        invoice_date: businessToday(),
        lines: lines.map((line) => ({
          raw_description: line.rawName,
          category: line.resolved!.item.category || "Item",
          product_id: line.resolved!.product!.id,
          item_master_id: line.resolved!.item.id,
          internal_code: line.resolved!.code,
          supplier_item_code: line.supplierCode || null,
          supplier_item_description: line.rawName,
          quantity: line.quantity,
          unit: line.unit,
          rate: line.rate,
          gst_rate: Number(getItemGstRate(line.resolved!.item) || 0),
          location_id: line.resolved!.locationId || store.locations[0]?.id || null,
        })),
        notes: "Posted from mobile Purchase",
      });
      pushRecent({
        kind: "purchase_entry",
        title: "Purchase",
        subtitle: store.parties.find((p) => p.id === purchaseSupplierId)?.name || "Supplier",
        status: "submitted",
      });
      setPurchaseStep("done");
      setStatus(null);
    } catch (error) {
      setStatus({ tone: "error", text: error instanceof Error ? error.message : "Purchase failed. Lines kept." });
    } finally {
      setSaving(false);
      submitLock.current = false;
    }
  };

  // —— Returns ——
  const onReturnScan = (kind: "purchase_return" | "sales_return") => {
    const exact = resolveFromCode(returnScan);
    if (!exact) {
      setStatus({ tone: "error", text: "Item not found." });
      return;
    }
    setReturnItem(exact);
    setReturnQty(1);
    if (kind === "purchase_return") {
      const hasPurchase = store.purchaseLines.some(
        (line) => line.product_id === exact.product?.id || line.mapped_product_passport_id === exact.product?.id,
      );
      setStatus(hasPurchase ? null : { tone: "error", text: "No linked purchase found for this item." });
    } else {
      const hasSale = store.saleLines.some((line) => line.product_id === exact.product?.id);
      setStatus(hasSale ? null : { tone: "error", text: "No linked sale found for this item." });
    }
  };

  const submitPurchaseReturn = async () => {
    if (submitLock.current || saving || !returnItem?.product) return;
    const purchaseLine = store.purchaseLines.find(
      (line) => line.product_id === returnItem.product!.id || line.mapped_product_passport_id === returnItem.product!.id,
    );
    if (!purchaseLine) {
      setStatus({ tone: "error", text: "No original purchase to return against." });
      return;
    }
    submitLock.current = true;
    setSaving(true);
    try {
      await store.submitOperationalForm("purchase_return", {
        purchase_id: purchaseLine.purchase_entry_id,
        purchase_entry_id: purchaseLine.purchase_entry_id,
        item_code: returnItem.code,
        quantity: returnQty,
        reason: returnReason,
      });
      setReturnDone("Purchase return submitted");
      pushRecent({ kind: "purchase_return", title: "Purchase Return", subtitle: returnItem.item.item_name, status: "submitted" });
      setStatus(null);
    } catch (error) {
      setStatus({ tone: "error", text: error instanceof Error ? error.message : "Return failed. Data kept." });
    } finally {
      setSaving(false);
      submitLock.current = false;
    }
  };

  const submitSalesReturn = async () => {
    if (submitLock.current || saving || !returnItem?.product) return;
    const saleLine = store.saleLines.find((line) => line.product_id === returnItem.product!.id);
    if (!saleLine) {
      setStatus({ tone: "error", text: "No original sale to return against." });
      return;
    }
    submitLock.current = true;
    setSaving(true);
    try {
      await store.submitOperationalForm("sales_return", {
        sale_id: saleLine.sale_entry_id,
        product_id: returnItem.product.id,
        reason: returnReason,
        condition: returnCondition,
        refund_amount: Number(saleLine.selling_price || 0) * returnQty,
      });
      setReturnDone("Sales return submitted");
      pushRecent({ kind: "sales_return", title: "Sales Return", subtitle: returnItem.item.item_name, status: "submitted" });
      setStatus(null);
    } catch (error) {
      setStatus({ tone: "error", text: error instanceof Error ? error.message : "Return failed. Data kept." });
    } finally {
      setSaving(false);
      submitLock.current = false;
    }
  };

  const navigate = (next: MobileScreen) => { setStatus(null); setScreen(next); };
  const parentSection = FORM_SECTION[screen as MobileDockForm];
  const homeActive = screen === "home" || !!parentSection || SECTIONS.some((section) => section.id === screen);
  const pendingWork = store.workItems.filter((work) =>
    !["done", "cancelled"].includes(work.status) &&
    (work.assigned_user_id === (auth.user?.id || store.activeUser.id))
  );
  const showUniversalScan = screen === "home" || screen === "scan";
  const formHasSticky = [
    "godown_transfer",
    "job_issue",
    "job_receive",
    "sales_invoice",
    "purchase_entry",
    "purchase_return",
    "sales_return",
  ].includes(screen);

  const shell = (
    <div className={`relative flex flex-col bg-paper ${framed ? "h-[min(780px,86vh)] min-h-[640px]" : "min-h-[100dvh]"}`}>
      <header className="sticky top-0 z-30 bg-paper/95 px-4 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))] backdrop-blur">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            {screen !== "home" && <button type="button" onClick={() => navigate(parentSection || "home")} aria-label={parentSection ? `Back to ${parentSection}` : "Back to home"} className="grid h-11 w-11 shrink-0 place-items-center rounded-xl text-sageDark active:bg-white"><ArrowLeft size={20} /></button>}
            <div className="min-w-0">
            <p className="text-[15px] font-semibold leading-tight text-ink">threadflo</p>
            <p className="truncate text-[12px] font-medium leading-tight text-muted">
              {auth.user?.businessName || store.businessGroup?.name || "Worker OS"}
            </p>
          </div>
            </div>
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => navigate("recent")}
              className={`grid h-10 w-10 place-items-center rounded-full transition ${screen === "recent" ? "bg-sageSoft text-sageDark" : "text-muted active:bg-white"}`}
              aria-label="Recent"
            >
              <Clock3 size={18} strokeWidth={1.75} />
            </button>
            <button
              type="button"
              onClick={() => setProfileOpen(true)}
              className="grid h-10 w-10 place-items-center rounded-full text-muted transition active:bg-white"
              aria-label="Profile"
            >
              <UserRound size={18} strokeWidth={1.75} />
            </button>
          </div>
        </div>
        {showUniversalScan ? (
          <div className="mt-2.5">
            <MobileScanSearchBar
              code={scanCode}
              onCodeChange={setScanCode}
              onSubmit={runTopScan}
              onScanAttempt={attemptCameraScan}
            />
          </div>
        ) : null}
      </header>

      <main ref={mainRef} className={`min-h-0 flex-1 overflow-y-auto px-4 py-4 ${formHasSticky ? "pb-40" : "pb-28"}`}>
        {status ? (
          <div className="mb-3">
            <MobileStatusBanner tone={status.tone}>{status.text}</MobileStatusBanner>
          </div>
        ) : null}
        {renderScreen()}
      </main>

      <nav aria-label="Main navigation" className="fixed inset-x-0 bottom-0 z-30 border-t border-[#e8dfd0] bg-[#fbf8f1]/95 px-3 backdrop-blur" style={{ paddingBottom: "max(0.5rem, env(safe-area-inset-bottom))" }}>
        <div className="mx-auto flex max-w-lg items-stretch py-1.5">
          {([
            { id: "home", label: "Home", Icon: Home, active: homeActive },
            { id: "scan", label: "Scan", Icon: ScanLine, active: screen === "scan" },
            { id: "notifications", label: "Notifications", Icon: Bell, active: screen === "notifications" },
            { id: "more", label: "More", Icon: Ellipsis, active: screen === "more" || screen === "recent" },
          ] as const).map(({ id, label, Icon, active }) => (
            <button key={id} type="button" onClick={() => navigate(id)} aria-current={active ? "page" : undefined} className={`relative flex min-h-[52px] min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-xl ${active ? "bg-sageSoft text-sageDark" : "text-muted"}`}>
              <Icon size={20} strokeWidth={active ? 2.25 : 1.75} />
              <span className="text-[10px] font-medium">{label}</span>
              {id === "notifications" && pendingWork.length > 0 && <span className="absolute right-[22%] top-1 h-2 w-2 rounded-full bg-brass" />}
            </button>
          ))}
        </div>
      </nav>

      <MobileBottomSheet open={profileOpen} title="Account" onClose={() => setProfileOpen(false)}>
        <div className="grid gap-1 text-[14px]">
          <p className="font-semibold text-ink">{auth.user?.name || store.activeUser.name}</p>
          <p className="text-muted">{auth.user?.email || store.activeUser.email}</p>
          <p className="text-muted">{auth.user?.businessName || store.businessGroup?.name}</p>
        </div>
      </MobileBottomSheet>

      <MobileBottomSheet open={quickCustomerOpen} title="Add Customer" onClose={() => setQuickCustomerOpen(false)}>
        <div className="grid gap-3">
          <MobileField label="Name">
            <MobileInput value={saleCustomerName} onChange={(e) => setSaleCustomerName(e.target.value)} />
          </MobileField>
          <MobileField label="Phone">
            <MobileInput value={saleCustomerPhone} onChange={(e) => setSaleCustomerPhone(e.target.value)} inputMode="tel" />
          </MobileField>
          <MobilePrimaryButton type="button" onClick={() => setQuickCustomerOpen(false)}>
            Save
          </MobilePrimaryButton>
        </div>
      </MobileBottomSheet>

      <MobileBottomSheet open={quickSupplierOpen} title="Add Supplier" onClose={() => setQuickSupplierOpen(false)}>
        <div className="grid gap-3">
          <MobileField label="Name">
            <MobileInput value={newSupplierName} onChange={(e) => setNewSupplierName(e.target.value)} />
          </MobileField>
          <MobilePrimaryButton type="button" onClick={createInlineSupplier}>
            Save
          </MobilePrimaryButton>
        </div>
      </MobileBottomSheet>

      <MobileBottomSheet open={createItemOpen} title="Create Item" onClose={() => setCreateItemOpen(false)}>
        <div className="grid gap-3">
          <MobileField label="Item name">
            <MobileInput value={newItemName} onChange={(e) => setNewItemName(e.target.value)} />
          </MobileField>
          <MobilePrimaryButton type="button" onClick={createInlineItem}>
            Create & add
          </MobilePrimaryButton>
        </div>
      </MobileBottomSheet>
    </div>
  );

  function renderScreen() {
    const row = (label: string, description: string, Icon: typeof Home, onClick: () => void, draft = false) => (
      <button key={label} type="button" onClick={onClick} className="flex min-h-[64px] w-full items-center gap-3 rounded-xl border border-[#e8dfd0] bg-white px-3.5 py-3 text-left transition active:bg-sageSoft">
        <Icon size={21} className="shrink-0 text-sageDark" strokeWidth={1.75} />
        <span className="min-w-0 flex-1"><span className="block text-[14px] font-semibold text-ink">{label}</span>{description && <span className="mt-0.5 block text-[12px] text-muted">{description}</span>}</span>
        {draft && <span className="text-[11px] font-medium text-brass">Draft</span>}<ChevronRight size={16} className="shrink-0 text-muted" />
      </button>
    );
    const formRow = (form: MobileDockForm, label: string, description: string, Icon: typeof Home) => row(label, description, Icon, () => openForm(form), draftForms.has(form));
    const linkRow = (label: string, description: string, href: string) => !availablePaths.has(`/${href.split("/").filter(Boolean)[0]}`) ? (
      <div key={label} className="rounded-xl border border-[#e8dfd0] bg-white/60 px-3.5 py-3"><p className="text-[14px] font-semibold text-muted">{label}</p><p className="mt-0.5 text-[12px] text-muted">Not available for your role</p></div>
    ) : (
      <a key={label} href={href} target="_blank" rel="noopener noreferrer" className="flex min-h-[64px] items-center gap-3 rounded-xl border border-[#e8dfd0] bg-white px-3.5 py-3 text-ink">
        <ExternalLink size={19} className="shrink-0 text-sageDark" /><span className="flex-1"><span className="block text-[14px] font-semibold">{label}</span><span className="block text-[12px] text-muted">{description} · Opens in new tab</span></span><ChevronRight size={16} />
      </a>
    );
    if (screen === "home") return (
      <MobileFormShell>
        <MobileFormHeader title="What would you like to do?" subtitle="Choose a section to get started" />
        <div className="grid gap-2">{SECTIONS.map(({ id, label, Icon }) => row(label, "", Icon, () => navigate(id), Array.from(draftForms).some((form) => FORM_SECTION[form] === id)))}</div>
        {draftForms.size > 0 && row("Continue your work", `${draftForms.size} unfinished tasks`, Clock3, () => navigate("recent"))}
      </MobileFormShell>
    );
    if (SECTIONS.some((section) => section.id === screen)) return (
      <MobileFormShell>
        <MobileFormHeader title={SECTIONS.find((section) => section.id === screen)!.label} />
        <div className="grid gap-2.5">
          {screen === "purchase" && <>
            {formRow("purchase_entry", "Purchase Entry", "New purchase from supplier", ReceiptText)}
            {formRow("purchase_return", "Purchase Return", "Return items to supplier", RotateCcw)}
            {linkRow("Supplier Payments", "View and record payments", "/payments")}
            {row("Suppliers", "View or add suppliers", Users, () => navigate("suppliers"))}
          </>}
          {screen === "production" && <>
            {formRow("job_issue", "Job Issue", "Send items to karigar", ClipboardList)}
            {formRow("job_receive", "Job Receive", "Receive completed work", ClipboardCheck)}
            {linkRow("Finished Goods Tagging", "Record finished production", "/production/finished-goods-tagging")}
            {linkRow("QC / Correction", "Review work and corrections", "/production/qc-correction")}
            {linkRow("Karigar / Jobbers", "Manage workers", "/profiles/karigars")}
          </>}
          {screen === "sales" && <>
            {formRow("sales_invoice", "Sales Invoice (POS)", "Create a new sale", ShoppingBag)}
            {formRow("sales_return", "Sales Return", "Handle customer returns", RotateCcw)}
            {row("Customers", "View or add customers", Users, () => navigate("customers"))}
          </>}
          {screen === "inventory" && <>
            {formRow("godown_transfer", "Godown Transfer", "Move stock between locations", ArrowLeftRight)}
            {linkRow("Stock", "View stock and movements", "/stock")}
            {linkRow("Items", "View or add items", "/purchase/inventory-master")}
          </>}
          {screen === "customers" && <>{linkRow("Customer List", "View customers or create a customer", "/customers")}</>}
          {screen === "suppliers" && <>
            {linkRow("Supplier List", "View all suppliers", "/profiles/suppliers")}
            {row("Add Supplier", "Create a new supplier", Users, () => setQuickSupplierOpen(true))}
          </>}
          {screen === "reports" && <>
            {linkRow("Sales Reports", "Sales and performance", "/sales/analysis")}
            {linkRow("Purchase Reports", "Purchases and supplier analysis", "/purchase/analysis")}
            {linkRow("Production Reports", "Job work and production", "/production/analysis")}
            {linkRow("All Reports", "Business reports", "/reports")}
          </>}
        </div>
      </MobileFormShell>
    );
    if (screen === "notifications") return (
      <MobileFormShell>
        <MobileFormHeader title="Notifications" subtitle="Your pending work" />
        {pendingWork.length ? pendingWork.map((work) => row(work.title, work.description, Bell, () => navigate(work.module === "visual_fingerprint" ? "inventory" : work.module))) : <MobileStatusBanner>No pending work assigned to you.</MobileStatusBanner>}
        {row("Recent activity", "Review submissions and continue drafts", Clock3, () => navigate("recent"))}
      </MobileFormShell>
    );
    if (screen === "more") return (
      <MobileFormShell>
        <MobileFormHeader title="More" />
        <div className="grid gap-2.5">
          {row("Account", "View your profile", UserRound, () => setProfileOpen(true))}
          {row("Recent activity", "Submissions and unfinished tasks", Clock3, () => navigate("recent"))}
          {linkRow("Settings", "Manage your preferences", "/settings")}
        </div>
      </MobileFormShell>
    );

    if (screen === "scan") {
      return (
        <MobileFormShell>
          {scanResult ? (
            <div className="grid gap-4">
              <MobileItemCard
                resolved={scanResult}
                meta={`${locationName(store.locations, scanResult.locationId)} · ${scanResult.qtyOnHand} ${scanResult.unit}`}
              />
              <ProductPhoto item={scanResult.item} productId={scanResult.product?.id} />
              <p className="text-[13px] font-medium text-muted">Next</p>
              <div className="grid grid-cols-2 gap-2">
                <MobileSecondaryButton
                  type="button"
                  onClick={() => window.open(`/print/barcode/${scanResult.product?.id || scanResult.item.id}`, "_blank", "noopener,noreferrer")}
                >
                  Print Label
                </MobileSecondaryButton>
                <MobileSecondaryButton
                  type="button"
                  onClick={() => {
                    setPendingTransferItem(scanResult);
                    setTransferStep("scan");
                    openForm("godown_transfer");
                  }}
                >
                  Move
                </MobileSecondaryButton>
                <MobileSecondaryButton
                  type="button"
                  onClick={() => {
                    setIssueItem(scanResult);
                    setIssueQty(1);
                    openForm("job_issue");
                  }}
                >
                  Issue
                </MobileSecondaryButton>
                <MobileSecondaryButton
                  type="button"
                  onClick={() => {
                    const rate = Number(scanResult.item.sale_rate || scanResult.item.retail_rate || 0);
                    if (scanResult.product) {
                      setSaleLines([{ id: `sl-${Date.now()}`, resolved: scanResult, quantity: 1, rate }]);
                      setSaleStep("cart");
                    }
                    openForm("sales_invoice");
                  }}
                >
                  Sell
                </MobileSecondaryButton>
              </div>
            </div>
          ) : null}
          {scanMatches.length ? (
            <MobileFormSection title="Matches">
              {scanMatches.map((match) => (
                <MobileItemCard
                  key={match.item.id}
                  resolved={match}
                  meta={`${locationName(store.locations, match.locationId)} · ${match.qtyOnHand} ${match.unit}`}
                  onClick={() => {
                    setScanResult(match);
                    setScanMatches([]);
                  }}
                />
              ))}
            </MobileFormSection>
          ) : null}
        </MobileFormShell>
      );
    }

    if (screen === "recent") {
      const drafts = recent.filter((r) => r.status === "draft" || draftForms.has(r.kind as MobileDockForm));
      const submitted = recent.filter((r) => r.status === "submitted");
      const failed = recent.filter((r) => r.status === "failed");
      const scanned = recent.filter((r) => r.kind === "scan");
      const section = (title: string, entries: RecentEntry[]) =>
        entries.length ? (
          <MobileFormSection key={title} title={title}>
            {entries.map((entry) => (
              <button
                key={entry.id}
                type="button"
                onClick={() => {
                  if (entry.kind !== "scan") openForm(entry.kind);
                  else setScreen("scan");
                }}
                className="flex w-full items-center gap-3 rounded-2xl bg-white px-3.5 py-3.5 text-left active:scale-[0.99]"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-medium text-ink">{entry.title}</span>
                  <span className="mt-0.5 block truncate text-[12px] text-muted">
                    {entry.subtitle} · {relativeTime(entry.at)}
                  </span>
                </span>
                <span className="text-muted">→</span>
              </button>
            ))}
          </MobileFormSection>
        ) : null;
      return (
        <MobileFormShell>
          <MobileFormHeader title="Recent" />
          {!recent.length && !draftForms.size ? (
            <p className="py-8 text-center text-[14px] text-muted">No recent activity yet.</p>
          ) : null}
          {draftForms.size ? (
            <MobileFormSection title="Drafts">
              {Array.from(draftForms).map((form) => (
                <button
                  key={form}
                  type="button"
                  onClick={() => openForm(form)}
                  className="flex h-12 w-full items-center justify-between rounded-2xl bg-white px-3.5 text-[15px] font-medium text-ink"
                >
                  {ALL_DOCK.find((d) => d.form === form)?.label || form}
                  <span className="text-[12px] text-brass">Open</span>
                </button>
              ))}
            </MobileFormSection>
          ) : null}
          {section("Failed", failed)}
          {section("Submitted", submitted)}
          {section("Scanned", scanned)}
          {section("Other", drafts.filter((d) => d.status === "draft"))}
        </MobileFormShell>
      );
    }

    if (screen === "godown_transfer") {
      const destName = locationName(store.locations, transferDestId);
      if (transferStep === "done") {
        return (
          <MobileSuccessScreen
            title="Transfer complete"
            detail={`${transferLines.length || "Items"} moved to ${destName}`}
            primaryLabel="Scan More"
            onPrimary={() => {
              setTransferLines([]);
              setTransferStep("scan");
            }}
            secondaryLabel="Done"
            onSecondary={() => {
              setTransferLines([]);
              setTransferStep("setup");
              setScreen("home");
            }}
          />
        );
      }
      if (transferStep === "review") {
        return (
          <MobileFormShell>
            <MobileFormHeader title="Review" onBack={() => setTransferStep("scan")} />
            <MobileReviewScreen title={`${locationName(store.locations, transferLines[0]?.resolved.locationId)} → ${destName}`}>
              {transferLines.map((line) => (
                <MobileLineItemCard
                  key={line.id}
                  title={line.resolved.item.item_name}
                  code={line.resolved.code}
                  qtyLabel={`${line.quantity} ${line.resolved.unit}`}
                />
              ))}
            </MobileReviewScreen>
            <MobileStickyFooter>
              <p className="text-[14px] font-medium text-muted">{transferLines.length} items</p>
              <MobilePrimaryButton type="button" className="ml-auto" loading={saving} onClick={submitTransfer}>
                Submit →
              </MobilePrimaryButton>
            </MobileStickyFooter>
          </MobileFormShell>
        );
      }
      if (transferStep === "setup") {
        return (
          <MobileFormShell>
            <MobileFormHeader title="Move Stock" />
            <MobileEntityPicker
              label="To"
              value={transferDestId}
              onChange={setTransferDestId}
              options={store.locations.map((l) => ({ id: l.id, label: l.name }))}
              placeholder="Select godown"
            />
            <MobilePrimaryButton type="button" className="w-full" disabled={!transferDestId} onClick={() => setTransferStep("scan")}>
              Continue →
            </MobilePrimaryButton>
          </MobileFormShell>
        );
      }
      // scan step
      return (
        <MobileFormShell>
          <MobileFormHeader
            title="Move Stock"
            subtitle={`To ${destName}`}
            onBack={() => setTransferStep("setup")}
          />
          <MobileFormSection title="Scan items">
            <MobileScanInput
              code={transferScan}
              onCodeChange={setTransferScan}
              onSubmit={onTransferScan}
              onScanAttempt={attemptCameraScan}
              placeholder="Scan item"
            />
          </MobileFormSection>
          {pendingTransferItem ? (
            <div className="grid gap-3 rounded-2xl bg-white p-3.5">
              <MobileItemCard
                resolved={pendingTransferItem}
                meta={`${locationName(store.locations, pendingTransferItem.locationId)} → ${destName}`}
              />
              <MobileQtyStepper value={pendingTransferQty} onChange={setPendingTransferQty} unit={pendingTransferItem.unit} />
              <MobilePrimaryButton type="button" onClick={addTransferPending}>
                Add
              </MobilePrimaryButton>
            </div>
          ) : null}
          <MobileFormSection title={transferLines.length ? `Added · ${transferLines.length}` : undefined}>
            {transferLines.map((line) => (
              <MobileLineItemCard
                key={line.id}
                title={line.resolved.item.item_name}
                code={line.resolved.code}
                subtitle={`${locationName(store.locations, line.resolved.locationId)} → ${destName}`}
                qtyLabel={`${line.quantity} ${line.resolved.unit}`}
                onRemove={() => setTransferLines((rows) => rows.filter((r) => r.id !== line.id))}
              >
                <MobileQtyStepper
                  value={line.quantity}
                  onChange={(qty) => setTransferLines((rows) => rows.map((r) => (r.id === line.id ? { ...r, quantity: qty } : r)))}
                  unit={line.resolved.unit}
                />
              </MobileLineItemCard>
            ))}
          </MobileFormSection>
          <MobileStickyFooter>
            <p className="text-[14px] font-medium text-muted">{transferLines.length} items</p>
            <MobilePrimaryButton type="button" className="ml-auto" disabled={!transferLines.length} onClick={() => setTransferStep("review")}>
              Review →
            </MobilePrimaryButton>
          </MobileStickyFooter>
        </MobileFormShell>
      );
    }

    if (screen === "job_issue") {
      if (issueDone) {
        return (
          <MobileSuccessScreen
            title={issueDone.title}
            detail={issueDone.detail}
            primaryLabel="Issue Another"
            onPrimary={() => setIssueDone(null)}
            secondaryLabel="Done"
            onSecondary={() => {
              setIssueDone(null);
              setScreen("home");
            }}
          />
        );
      }
      const workers = store.parties.filter((p) => WORKER_TYPES.has(String(p.party_type)));
      return (
        <MobileFormShell>
          <MobileFormHeader title="Issue Work" />
          <MobileEntityPicker
            label="Worker"
            value={issueWorkerId}
            onChange={setIssueWorkerId}
            options={(workers.length ? workers : store.parties).map((p) => ({ id: p.id, label: p.name }))}
            placeholder="Select worker"
          />
          <MobileScanInput
            code={issueScan}
            onCodeChange={setIssueScan}
            onSubmit={onIssueScan}
            onScanAttempt={attemptCameraScan}
            placeholder="Scan item"
          />
          {issueItem ? (
            <div className="grid gap-3 rounded-2xl bg-white p-3.5">
              <MobileItemCard
                resolved={issueItem}
                meta={`${locationName(store.locations, issueItem.locationId)} · ${issueItem.statusLabel}`}
              />
              <MobileField label="Work type">
                <MobileInput value={issueWorkType} onChange={(e) => setIssueWorkType(e.target.value)} placeholder="Embroidery" />
              </MobileField>
              <div>
                <p className="mb-1.5 text-[13px] font-medium text-muted">Qty</p>
                <MobileQtyStepper value={issueQty} onChange={setIssueQty} unit={issueItem.unit} />
              </div>
              <MobileField label="Due">
                <MobileInput type="date" value={issueDue} onChange={(e) => setIssueDue(e.target.value)} />
              </MobileField>
              {issueRate > 0 ? (
                <MobileField label="Rate">
                  <MobileInput type="number" value={String(issueRate)} onChange={(e) => setIssueRate(Number(e.target.value) || 0)} />
                </MobileField>
              ) : null}
            </div>
          ) : null}
          <MobileStickyFooter>
            <MobilePrimaryButton type="button" className="ml-auto" loading={saving} disabled={!issueItem || !issueWorkerId} onClick={submitJobIssue}>
              Issue Item →
            </MobilePrimaryButton>
          </MobileStickyFooter>
        </MobileFormShell>
      );
    }

    if (screen === "job_receive") {
      if (receiveDone) {
        return (
          <MobileSuccessScreen
            title={receiveDone.title}
            detail={receiveDone.detail}
            primaryLabel={receiveDone.rework ? "Issue Again" : "Receive Another"}
            onPrimary={() => {
              if (receiveDone.rework) openForm("job_issue");
              setReceiveDone(null);
            }}
            secondaryLabel="Done"
            onSecondary={() => {
              setReceiveDone(null);
              setScreen("home");
            }}
          />
        );
      }
      const slip = store.jobIssueSlips.find((s) => s.id === receiveSlipId);
      const party = slip ? store.parties.find((p) => p.id === slip.issued_to_party_id) : null;
      return (
        <MobileFormShell>
          <MobileFormHeader title="Receive Work" />
          <MobileScanInput
            code={receiveScan}
            onCodeChange={setReceiveScan}
            onSubmit={onReceiveScan}
            onScanAttempt={attemptCameraScan}
            placeholder="Scan issued item"
          />
          <MobileEntityPicker
            label="Or find job issue"
            value={receiveSlipId}
            onChange={setReceiveSlipId}
            options={openSlips.map((s) => ({ id: s.id, label: s.slip_number }))}
            placeholder="Select issue slip"
          />
          {slip ? (
            <div className="grid gap-3 rounded-2xl bg-white p-3.5">
              <p className="text-[16px] font-medium text-ink">{slip.slip_number}</p>
              <p className="text-[12px] font-medium text-muted">{party?.name || "Worker"}</p>
              <div>
                <p className="mb-1.5 text-[13px] font-medium text-muted">Received</p>
                <MobileQtyStepper value={receiveQty} onChange={setReceiveQty} />
              </div>
              <p className="text-[13px] font-medium text-muted">Result</p>
              <MobileStatusSelector
                value={receiveResult}
                onChange={setReceiveResult}
                options={[
                  { id: "accepted", label: "Accepted" },
                  { id: "rework", label: "Rework" },
                  { id: "partial", label: "Partial" },
                ]}
              />
              <JobReceivePhoto photo={receivePhoto} onChange={setReceivePhoto} onBusy={setReceivePhotoBusy} />
            </div>
          ) : null}
          <MobileStickyFooter>
            <MobilePrimaryButton type="button" className="ml-auto" loading={saving} disabled={!receiveSlipId || receivePhotoBusy} onClick={submitJobReceive}>
              Receive →
            </MobilePrimaryButton>
          </MobileStickyFooter>
        </MobileFormShell>
      );
    }

    if (screen === "sales_invoice") {
      if (saleStep === "done") {
        return (
          <MobileSuccessScreen
            title="Sale complete"
            detail={`${saleLines.length} items · ${formatMoney(saleTotal)}`}
            primaryLabel="New Sale"
            onPrimary={() => {
              setSaleLines([]);
              setSaleStep("cart");
            }}
            secondaryLabel="Done"
            onSecondary={() => {
              setSaleLines([]);
              setSaleStep("cart");
              setScreen("home");
            }}
          />
        );
      }
      if (saleStep === "review") {
        return (
          <MobileFormShell>
            <MobileFormHeader title="Complete Sale" onBack={() => setSaleStep("cart")} />
            <p className="text-sm font-medium text-muted">
              {saleCustomerName}
              {saleCustomerPhone ? ` · ${saleCustomerPhone}` : ""}
            </p>
            <MobileAmountSummary
              rows={[
                { label: "Subtotal", value: formatMoney(saleSubtotal) },
                { label: "Discount", value: formatMoney(saleDiscount) },
                { label: "GST", value: formatMoney(saleGst) },
              ]}
              totalLabel="Total"
              totalValue={formatMoney(saleTotal)}
            />
            <p className="text-[13px] font-medium text-muted">Payment</p>
            <MobileStatusSelector
              value={salePayment}
              onChange={setSalePayment}
              options={[
                { id: "cash", label: "Cash" },
                { id: "card", label: "Card" },
                { id: "upi", label: "UPI" },
              ]}
            />
            <MobileStickyFooter>
              <MobilePrimaryButton type="button" className="ml-auto" loading={saving} onClick={submitSale}>
                Complete →
              </MobilePrimaryButton>
            </MobileStickyFooter>
          </MobileFormShell>
        );
      }
      return (
        <MobileFormShell>
          <MobileFormHeader title="New Sale" />
          <div className="flex gap-2">
            <div className="min-w-0 flex-1">
              <MobileField label="Customer">
                <MobileInput value={saleCustomerName} onChange={(e) => setSaleCustomerName(e.target.value)} />
              </MobileField>
            </div>
            <MobileSecondaryButton type="button" className="mt-6 shrink-0 px-3" onClick={() => setQuickCustomerOpen(true)}>
              Add
            </MobileSecondaryButton>
          </div>
          <MobileScanInput
            code={saleScan}
            onCodeChange={setSaleScan}
            onSubmit={onSaleScan}
            onScanAttempt={attemptCameraScan}
            placeholder="Scan product"
          />
          <MobileFormSection title="Cart">
            {saleLines.map((line) => (
              <MobileLineItemCard
                key={line.id}
                title={line.resolved.item.item_name}
                code={line.resolved.code}
                subtitle={`${formatMoney(line.rate)} · ${locationName(store.locations, line.resolved.locationId)}`}
                qtyLabel={`${line.quantity} × ${formatMoney(line.rate)}`}
                onRemove={() => setSaleLines((rows) => rows.filter((r) => r.id !== line.id))}
              >
                <MobileQtyStepper
                  value={line.quantity}
                  onChange={(qty) => setSaleLines((rows) => rows.map((r) => (r.id === line.id ? { ...r, quantity: qty } : r)))}
                />
              </MobileLineItemCard>
            ))}
            {!saleLines.length ? <p className="text-[14px] font-medium text-muted">Cart is empty.</p> : null}
          </MobileFormSection>
          <MobileStickyFooter>
            <p className="text-[14px] font-semibold text-sageDark">{saleLines.length ? formatMoney(saleSubtotal) : "—"}</p>
            <MobilePrimaryButton type="button" className="ml-auto" disabled={!saleLines.length} onClick={() => setSaleStep("review")}>
              Continue →
            </MobilePrimaryButton>
          </MobileStickyFooter>
        </MobileFormShell>
      );
    }

    if (screen === "purchase_entry") {
      if (!manualPurchase) {
        return (
          <MobileFormShell>
            <InvoicePurchase draft={invoiceDraft} onDraft={setInvoiceDraft} onManual={() => setManualPurchase(true)} />
          </MobileFormShell>
        );
      }
      if (purchaseStep === "done") {
        return (
          <MobileSuccessScreen
            title="Purchase saved"
            detail={store.parties.find((p) => p.id === purchaseSupplierId)?.name || ""}
            primaryLabel="New Purchase"
            onPrimary={() => {
              setPurchaseLines([]);
              setPurchaseStep("supplier");
            }}
            secondaryLabel="Done"
            onSecondary={() => {
              setPurchaseLines([]);
              setPurchaseStep("supplier");
              setScreen("home");
            }}
          />
        );
      }
      if (purchaseStep === "review") {
        const total = purchaseLines.reduce((s, l) => s + l.quantity * l.rate, 0);
        return (
          <MobileFormShell>
            <MobileFormHeader title="Review Purchase" onBack={() => setPurchaseStep("items")} />
            <p className="text-sm font-medium text-muted">
              {store.parties.find((p) => p.id === purchaseSupplierId)?.name} · {purchaseInvoiceNo || "No invoice #"}
            </p>
            {purchaseLines.map((line) => (
              <MobileLineItemCard
                key={line.id}
                title={line.rawName}
                code={line.supplierCode || line.resolved?.code}
                qtyLabel={`${line.quantity} ${line.unit} · ${formatMoney(line.rate)}`}
              />
            ))}
            <MobileAmountSummary rows={[{ label: "Items", value: String(purchaseLines.length) }]} totalLabel="Total" totalValue={formatMoney(total)} />
            <MobileStickyFooter>
              <MobilePrimaryButton type="button" className="ml-auto" loading={saving} onClick={submitPurchase}>
                Save →
              </MobilePrimaryButton>
            </MobileStickyFooter>
          </MobileFormShell>
        );
      }
      if (purchaseStep === "supplier") {
        return (
          <MobileFormShell>
            <MobileFormHeader title="New Purchase" />
            <MobileSecondaryButton type="button" className="w-full" onClick={() => setManualPurchase(false)}>
              Scan or upload invoice instead
            </MobileSecondaryButton>
            <MobileEntityPicker
              label="Supplier"
              value={purchaseSupplierId}
              onChange={setPurchaseSupplierId}
              options={store.parties.filter((p) => p.party_type === "supplier").map((p) => ({ id: p.id, label: p.name }))}
              placeholder="Select supplier"
            />
            <MobileSecondaryButton type="button" onClick={() => setQuickSupplierOpen(true)}>
              Add supplier
            </MobileSecondaryButton>
            <MobileField label="Invoice number">
              <MobileInput value={purchaseInvoiceNo} onChange={(e) => setPurchaseInvoiceNo(e.target.value)} placeholder="Optional" />
            </MobileField>
            <div className="grid gap-3">
              <MobilePrimaryButton type="button" className="w-full" disabled={!purchaseSupplierId} onClick={() => setPurchaseStep("items")}>
                Add items →
              </MobilePrimaryButton>
              <p className="text-center text-[12px] font-medium text-muted">Manual entry keeps the invoice optional.</p>
            </div>
          </MobileFormShell>
        );
      }
      return (
        <MobileFormShell>
          <MobileFormHeader title="Purchase items" onBack={() => setPurchaseStep("supplier")} subtitle={store.parties.find((p) => p.id === purchaseSupplierId)?.name} />
          <MobileScanInput
            code={purchaseScan}
            onCodeChange={setPurchaseScan}
            onSubmit={onPurchaseScan}
            onScanAttempt={attemptCameraScan}
            placeholder="Scan or find item"
          />
          <MobileFormSection title="Lines">
            {purchaseLines.map((line) => (
              <MobileLineItemCard
                key={line.id}
                title={line.rawName}
                code={line.supplierCode || line.resolved?.code}
                subtitle={line.linked ? "Linked ✓" : "Needs stock link"}
                onRemove={() => setPurchaseLines((rows) => rows.filter((r) => r.id !== line.id))}
              >
                <div className="grid grid-cols-2 gap-2">
                  <MobileField label="Qty">
                    <MobileInput
                      type="number"
                      value={String(line.quantity)}
                      onChange={(e) =>
                        setPurchaseLines((rows) =>
                          rows.map((r) => (r.id === line.id ? { ...r, quantity: Number(e.target.value) || 1 } : r)),
                        )
                      }
                    />
                  </MobileField>
                  <MobileField label="Rate">
                    <MobileInput
                      type="number"
                      value={String(line.rate)}
                      onChange={(e) =>
                        setPurchaseLines((rows) =>
                          rows.map((r) => (r.id === line.id ? { ...r, rate: Number(e.target.value) || 0 } : r)),
                        )
                      }
                    />
                  </MobileField>
                </div>
              </MobileLineItemCard>
            ))}
          </MobileFormSection>
          <MobileStickyFooter>
            <p className="text-[14px] font-medium text-muted">{purchaseLines.length} lines</p>
            <MobilePrimaryButton type="button" className="ml-auto" disabled={!purchaseLines.length} onClick={() => setPurchaseStep("review")}>
              Review →
            </MobilePrimaryButton>
          </MobileStickyFooter>
        </MobileFormShell>
      );
    }

    if (screen === "purchase_return" || screen === "sales_return") {
      if (returnDone) {
        return (
          <MobileSuccessScreen
            title={returnDone}
            primaryLabel="Another Return"
            onPrimary={() => {
              setReturnDone(null);
              setReturnItem(null);
              setReturnScan("");
            }}
            secondaryLabel="Done"
            onSecondary={() => {
              setReturnDone(null);
              setScreen("home");
            }}
          />
        );
      }
      const isPurchase = screen === "purchase_return";
      const purchaseLine = returnItem?.product
        ? store.purchaseLines.find(
            (line) => line.product_id === returnItem.product!.id || line.mapped_product_passport_id === returnItem.product!.id,
          )
        : null;
      const saleLine = returnItem?.product ? store.saleLines.find((line) => line.product_id === returnItem.product!.id) : null;
      const purchase = purchaseLine ? store.purchases.find((p) => p.id === purchaseLine.purchase_entry_id) : null;
      const sale = saleLine ? store.saleEntries.find((s) => s.id === saleLine.sale_entry_id) : null;

      return (
        <MobileFormShell>
          <MobileFormHeader title={isPurchase ? "Purchase Return" : "Sales Return"} />
          <MobileScanInput
            code={returnScan}
            onCodeChange={setReturnScan}
            onSubmit={() => onReturnScan(screen)}
            onScanAttempt={attemptCameraScan}
            placeholder={isPurchase ? "Scan item or find purchase" : "Scan item or find sale"}
          />
          {returnItem ? (
            <div className="grid gap-3 rounded-2xl bg-white p-3.5">
              <MobileItemCard resolved={returnItem} />
              {isPurchase && purchaseLine ? (
                <p className="text-[12px] font-medium text-muted">
                  Original: {store.parties.find((p) => p.id === purchase?.supplier_id)?.name || "Supplier"} · Invoice {purchase?.invoice_number || purchaseLine.purchase_entry_id}
                </p>
              ) : null}
              {!isPurchase && saleLine ? (
                <p className="text-[12px] font-medium text-muted">
                  Original sale · {formatMoney(Number(saleLine.selling_price || 0))} · {sale?.customer_name || "Customer"}
                </p>
              ) : null}
              <div>
                <p className="mb-1.5 text-[13px] font-medium text-muted">Return qty</p>
                <MobileQtyStepper value={returnQty} onChange={setReturnQty} unit={returnItem.unit} />
              </div>
              <MobileField label="Reason">
                <MobileInput value={returnReason} onChange={(e) => setReturnReason(e.target.value)} />
              </MobileField>
              {!isPurchase ? (
                <>
                  <p className="text-[13px] font-medium text-muted">Condition</p>
                  <MobileStatusSelector
                    value={returnCondition}
                    onChange={setReturnCondition}
                    options={[
                      { id: "saleable", label: "Saleable" },
                      { id: "damaged", label: "Damaged" },
                      { id: "rework", label: "Rework" },
                    ]}
                  />
                </>
              ) : null}
            </div>
          ) : null}
          <MobileStickyFooter>
            <MobilePrimaryButton
              type="button"
              className="ml-auto"
              loading={saving}
              disabled={!returnItem || (isPurchase ? !purchaseLine : !saleLine)}
              onClick={isPurchase ? submitPurchaseReturn : submitSalesReturn}
            >
              Submit →
            </MobilePrimaryButton>
          </MobileStickyFooter>
        </MobileFormShell>
      );
    }

    return null;
  }

  if (framed) {
    return (
      <div className="flex min-h-[calc(100vh-4rem)] items-start justify-center bg-[#efe6d6]/60 px-4 py-6">
        <div className="relative w-full max-w-[420px] [transform:translateZ(0)] overflow-hidden rounded-[28px] bg-paper shadow-[0_16px_48px_rgba(33,30,25,0.14)] ring-1 ring-[#e4d9c8]">
          {shell}
        </div>
      </div>
    );
  }

  return shell;
}
