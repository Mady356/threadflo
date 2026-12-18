"use client";

import { businessToday } from "@/lib/threadflo/business-calendar";
import { ChangeEvent, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Copy, FilePlus2, FileUp, Printer, RotateCcw, Save, Trash2 } from "lucide-react";
import {
  BarcodeEntryBar,
  ChargesAdjustmentGrid,
  EditableTransactionGrid,
  ErpDetailTabs,
  ErpField,
  ErpFooterButton,
  ErpFormHeader,
  ErpFormShell,
  ErpSection,
  FormKeyboardShortcuts,
  StickyTransactionFooter,
  TransactionGridCell,
  TransactionTotalsBar,
  erpCellClass,
  erpInputClass,
  erpSelectClass,
  type ChargeRow,
  type ErpColumn,
} from "@/components/erp/erp-form";
import { getProductDisplayCode } from "@/lib/business-product-codes";
import { formatHumanLabel } from "@/lib/os-format";
import { useOSStore } from "@/lib/os-store";
import type { MediaPurpose, ProductMedia } from "@/lib/os-types";

type EntryLine = {
  id: string;
  appNo: string;
  productId: string;
  barcode: string;
  item: string;
  note: string;
  hsn: string;
  quantity: string;
  unit: string;
  rate: string;
  discount: string;
  gstRate: string;
  locationId: string;
};

type AttachmentDraft = { file: File; dataUrl: string; name: string; mediaType: ProductMedia["media_type"]; purpose: MediaPurpose };

const PCS_UNITS = new Set(["pcs", "pc", "piece", "pieces", "nos", "no"]);
const MTR_UNITS = new Set(["mtr", "m", "meter", "metre", "meters", "metres"]);

const GRID_COLUMNS: ErpColumn[] = [
  { key: "row", label: "#", width: "36px", align: "center" },
  { key: "lookup", label: "", width: "34px", align: "center" },
  { key: "appNo", label: "App No", width: "90px" },
  { key: "barcode", label: "Barcode", width: "130px" },
  { key: "item", label: "Item", width: "260px" },
  { key: "note", label: "Note", width: "150px" },
  { key: "hsn", label: "HSN", width: "90px" },
  { key: "quantity", label: "Qty", width: "72px", align: "right" },
  { key: "unit", label: "Unit", width: "74px" },
  { key: "rate", label: "Rate", width: "96px", align: "right" },
  { key: "discount", label: "Disc(%)", width: "72px", align: "right" },
  { key: "gstRate", label: "GST(%)", width: "72px", align: "right" },
  { key: "godown", label: "Godown", width: "130px" },
  { key: "amount", label: "Amount", width: "110px", align: "right" },
  { key: "remove", label: "", width: "36px", align: "center" },
];

const DETAIL_TABS = [
  { key: "billing", label: "Billing Terms", shortcut: "Ctrl+1" },
  { key: "adjustment", label: "Adjustment Details", shortcut: "Ctrl+2" },
  { key: "lr", label: "LR Details", shortcut: "Ctrl+3" },
  { key: "other", label: "Other Details", shortcut: "Ctrl+4" },
  { key: "attachment", label: "Attachment", shortcut: "Ctrl+5" },
];

const fileToDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

const mediaTypeFor = (file: File): ProductMedia["media_type"] =>
  file.type.startsWith("image/") ? "image" : file.type === "application/pdf" ? "pdf" : "document";

const money = (value: number) => `₹${(Math.round(value * 100) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const qtyFmt = (value: number) => (Math.round(value * 100) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

let seq = 0;
const newLine = (locationId: string): EntryLine => ({
  id: `line-${Date.now()}-${seq++}`,
  appNo: "",
  productId: "",
  barcode: "",
  item: "",
  note: "",
  hsn: "",
  quantity: "1",
  unit: "pcs",
  rate: "0",
  discount: "0",
  gstRate: "5",
  locationId,
});

export function PurchaseEntryForm() {
  const s = useOSStore();
  const invoiceInputRef = useRef<HTMLInputElement>(null);
  const purchaseParties = useMemo(() => s.parties.filter((party) => ["supplier", "manufacturer"].includes(party.party_type)), [s.parties]);
  const firstSupplier = purchaseParties[0] || s.parties[0];
  const defaultGodown = s.locations[0]?.id || "";
  const today = businessToday();

  const [header, setHeader] = useState({
    series: "Main",
    voucherPrefix: "PUR",
    voucherNo: "",
    voucherYear: "26-27",
    partyBillNo: "",
    supplierId: firstSupplier?.id || "",
    invoiceDate: today,
    accountingDate: today,
    alternativeDate: today,
    godownId: defaultGodown,
    inventoryAccount: "Purchase A/c",
    agent: "",
    headerHsn: "",
    companyEntityId: s.activeEntityId,
    supplierGstin: firstSupplier?.gstin || "",
    buyerGstin: s.companyEntities.find((entity) => entity.id === s.activeEntityId)?.gstin || "",
    remarks: "",
    reverseCharge: false,
    ignoreGst: false,
    manualGst: false,
    transport: "",
    lrNo: "",
    lrDate: "",
    waybill: "",
    parcels: "",
    weight: "",
    roundOff: "0",
  });
  const [lines, setLines] = useState<EntryLine[]>(() => [newLine(defaultGodown), newLine(defaultGodown)]);
  const [charges, setCharges] = useState<ChargeRow[]>([]);
  const [attachments, setAttachments] = useState<AttachmentDraft[]>([]);
  const [barcodeValue, setBarcodeValue] = useState("");
  const [detailTab, setDetailTab] = useState("billing");
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  const [posted, setPosted] = useState<Awaited<ReturnType<typeof s.createPurchaseEntryFromInvoice>> | null>(null);
  const [dirty, setDirty] = useState(false);

  const setField = <K extends keyof typeof header>(key: K, value: (typeof header)[K]) => {
    setDirty(true);
    setHeader((current) => {
      if (key === "supplierId") {
        const supplier = s.parties.find((party) => party.id === value);
        return { ...current, supplierId: value as string, supplierGstin: supplier?.gstin || current.supplierGstin };
      }
      if (key === "companyEntityId") {
        const entity = s.companyEntities.find((item) => item.id === value);
        return { ...current, companyEntityId: value as string, buyerGstin: entity?.gstin || current.buyerGstin };
      }
      return { ...current, [key]: value };
    });
  };

  const hsnForProduct = (productId?: string | null) => {
    const product = productId ? s.products.find((item) => item.id === productId) : null;
    const itemMaster = product?.item_master_id ? s.itemMasters.find((item) => item.id === product.item_master_id) : null;
    return itemMaster?.hsn_sac || "";
  };

  const updateLine = (id: string, key: keyof EntryLine, value: string) => {
    setDirty(true);
    setLines((current) =>
      current.map((line) => {
        if (line.id !== id) return line;
        if (key === "productId") {
          const product = s.products.find((item) => item.id === value);
          if (!product) return { ...line, productId: "", barcode: "", item: "" };
          return {
            ...line,
            productId: value,
            barcode: getProductDisplayCode(product) || product.barcode_value || product.barcode || product.id,
            item: line.item || product.title,
            hsn: line.hsn || hsnForProduct(value),
          };
        }
        return { ...line, [key]: value };
      }),
    );
  };

  const findProductByCode = (code: string) => {
    const value = code.trim().toLowerCase();
    if (!value) return null;
    return (
      s.products.find((product) =>
        [
          product.id,
          product.barcode,
          product.barcode_value,
          product.palki_sku,
          product.business_product_code,
          product.supplier_item_code,
          getProductDisplayCode(product),
        ].some((candidate) => String(candidate || "").toLowerCase() === value),
      ) || null
    );
  };

  const addLine = () => {
    setDirty(true);
    setLines((current) => [...current, newLine(header.godownId || defaultGodown)]);
  };
  const removeLine = (id: string) => {
    setDirty(true);
    setLines((current) => (current.length > 1 ? current.filter((line) => line.id !== id) : current));
  };
  const copyLine = (id: string) => {
    setDirty(true);
    setLines((current) => {
      const source = current.find((line) => line.id === id);
      if (!source) return current;
      const index = current.findIndex((line) => line.id === id);
      const clone = { ...source, id: `line-${Date.now()}-${seq++}` };
      const next = [...current];
      next.splice(index + 1, 0, clone);
      return next;
    });
  };

  const submitBarcode = () => {
    const product = findProductByCode(barcodeValue);
    if (!product) {
      setStatus(`No Master product matches "${barcodeValue}". Create/link it in Master, then scan again.`);
      return;
    }
    setDirty(true);
    setLines((current) => {
      const line: EntryLine = {
        ...newLine(header.godownId || defaultGodown),
        productId: product.id,
        barcode: getProductDisplayCode(product) || product.barcode_value || product.barcode || product.id,
        item: product.title,
        hsn: hsnForProduct(product.id),
      };
      const blankIndex = current.findIndex((entry) => !entry.productId && !entry.item.trim());
      if (blankIndex >= 0) {
        const next = [...current];
        next[blankIndex] = line;
        return next;
      }
      return [...current, line];
    });
    setBarcodeValue("");
    setStatus(`Added ${product.title} to the grid.`);
  };

  const lineTaxable = (line: EntryLine) => {
    const gross = Number(line.quantity || 0) * Number(line.rate || 0);
    return Math.max(0, gross * (1 - Number(line.discount || 0) / 100));
  };
  const lineTax = (line: EntryLine) => (header.ignoreGst ? 0 : (lineTaxable(line) * Number(line.gstRate || 0)) / 100);
  const lineAmount = (line: EntryLine) => lineTaxable(line) + lineTax(line);

  const totalQty = lines.reduce((sum, line) => sum + Number(line.quantity || 0), 0);
  const pcsTotal = lines.filter((line) => PCS_UNITS.has(line.unit.trim().toLowerCase())).reduce((sum, line) => sum + Number(line.quantity || 0), 0);
  const mtrTotal = lines.filter((line) => MTR_UNITS.has(line.unit.trim().toLowerCase())).reduce((sum, line) => sum + Number(line.quantity || 0), 0);
  const grossTotal = lines.reduce((sum, line) => sum + Number(line.quantity || 0) * Number(line.rate || 0), 0);
  const taxableTotal = lines.reduce((sum, line) => sum + lineTaxable(line), 0);
  const taxTotal = lines.reduce((sum, line) => sum + lineTax(line), 0);
  const chargesTotal = charges.reduce((sum, row) => {
    const amount = row.amount ? Number(row.amount) : (taxableTotal * Number(row.percent || 0)) / 100;
    return sum + (Number.isFinite(amount) ? amount : 0);
  }, 0);
  const roundOff = Number(header.roundOff || 0);
  const netAmount = taxableTotal + taxTotal + chargesTotal + roundOff;

  const updateCharge = (id: string, key: keyof ChargeRow, value: string) => {
    setDirty(true);
    setCharges((current) => current.map((row) => (row.id === id ? { ...row, [key]: value } : row)));
  };
  const addCharge = () => {
    setDirty(true);
    setCharges((current) => [...current, { id: `chg-${Date.now()}-${seq++}`, particulars: "", note: "", percent: "", amount: "" }]);
  };
  const removeCharge = (id: string) => setCharges((current) => current.filter((row) => row.id !== id));

  const handleAttachment = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const dataUrl = await fileToDataUrl(file);
    setAttachments((current) => [...current, { file, dataUrl, name: file.name, mediaType: mediaTypeFor(file), purpose: "invoice" }]);
    setStatus(`Attached ${file.name}.`);
    setDetailTab("attachment");
  };

  const resetForm = () => {
    setLines([newLine(defaultGodown), newLine(defaultGodown)]);
    setCharges([]);
    setAttachments([]);
    setBarcodeValue("");
    setPosted(null);
    setStatus("");
    setDirty(false);
    setHeader((current) => ({ ...current, voucherNo: "", partyBillNo: "", remarks: "" }));
  };

  const gridKeyDown = (event: React.KeyboardEvent<HTMLInputElement | HTMLSelectElement>, rowIndex: number, colKey: string) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    const isLast = rowIndex === lines.length - 1;
    if (isLast) addLine();
    const focus = () => {
      const next = document.querySelector<HTMLElement>(`[data-cell="${rowIndex + 1}:${colKey}"]`);
      next?.focus();
    };
    if (isLast) window.setTimeout(focus, 0);
    else focus();
  };

  const savePurchase = async () => {
    const validLines = lines.filter((line) => line.productId);
    if (!header.supplierId) return setStatus("Select a party (supplier) before saving.");
    if (!header.partyBillNo.trim() && attachments.length === 0) return setStatus("Enter Party Bill No or attach the supplier invoice.");
    if (!validLines.length) return setStatus("Add at least one item line linked to a Master product.");
    const invalid = validLines.find((line) => Number(line.quantity) <= 0 || Number(line.rate) < 0 || !line.unit.trim());
    if (invalid) return setStatus("Each line needs a unit, quantity > 0, and a non-negative rate.");

    setSaving(true);
    setStatus("Posting purchase entry, stock, accounting and analytics…");
    try {
      const storedAttachments = await Promise.all(
        attachments.map(async (attachment) => {
          const formData = new FormData();
          formData.append("file", attachment.file);
          const response = await fetch("/api/uploads", { method: "POST", body: formData });
          if (!response.ok) throw new Error("Attachment upload failed");
          const saved = (await response.json()) as { url?: string };
          return { media_url: saved.url || attachment.dataUrl, media_type: attachment.mediaType, purpose: attachment.purpose, file_name: attachment.name };
        }),
      );
      const submission = await s.submitOperationalForm<Awaited<ReturnType<typeof s.createPurchaseEntryFromInvoice>>>("purchase_entry", {
        supplier_id: header.supplierId,
        company_entity_id: header.companyEntityId,
        invoice_number: header.partyBillNo,
        invoice_date: header.invoiceDate,
        gstin_supplier: header.supplierGstin,
        gstin_buyer: header.buyerGstin,
        notes: header.remarks,
        ocr_payload: {
          source: "purchase_entry_form",
          voucher: `${header.voucherPrefix}/${header.voucherNo || "new"}/${header.voucherYear}`,
          series: header.series,
          accounting_date: header.accountingDate,
          alternative_date: header.alternativeDate,
          inventory_account: header.inventoryAccount,
          agent: header.agent,
          billing_terms: { reverse_charge: header.reverseCharge, ignore_gst: header.ignoreGst, manual_gst: header.manualGst },
          lr_details: { transport: header.transport, lr_no: header.lrNo, lr_date: header.lrDate, waybill: header.waybill, parcels: header.parcels, weight: header.weight },
          charges: charges.map((row) => ({ particulars: row.particulars, note: row.note, percent: Number(row.percent || 0), amount: Number(row.amount || 0) })),
          round_off: roundOff,
          net_amount: Math.round(netAmount * 100) / 100,
        },
        attachments: storedAttachments,
        lines: validLines.map((line) => ({
          supplier_code: line.barcode,
          raw_description: line.item,
          category: "saree",
          product_id: line.productId || null,
          internal_code: line.barcode || null,
          supplier_item_description: line.note || null,
          quantity: Number(line.quantity),
          unit: line.unit,
          rate: Number(line.rate),
          hsn_code: line.hsn || header.headerHsn,
          gst_rate: Number(line.gstRate),
          location_id: line.locationId,
        })),
      } as unknown as Record<string, unknown>);
      const result = submission.primaryRecord;
      setPosted(result);
      setDirty(false);
      setStatus(`Posted ${result.purchaseId} · ${result.lineCount} line(s) · Net ${money(netAmount)}.`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not post the purchase entry.");
    } finally {
      setSaving(false);
    }
  };

  const saveAndNew = async () => {
    await savePurchase();
    if (!saving) resetForm();
  };

  const voucherRef = `${header.voucherPrefix}/${header.voucherNo || "—"}/${header.voucherYear}`;

  return (
    <ErpFormShell>
      <input ref={invoiceInputRef} type="file" accept="image/*,application/pdf" className="hidden" onChange={handleAttachment} />

      <ErpFormHeader
        title="Purchase Entry"
        voucherRef={voucherRef}
        status={posted ? "posted" : "draft"}
        dirty={dirty}
        right={<span className="text-[11px] text-muted">{s.parties.find((party) => party.id === header.supplierId)?.name || "No party selected"}</span>}
      />

      {/* Voucher / party / stock header — three zones per reference geometry */}
      <ErpSection>
        <div className="grid gap-x-4 gap-y-2.5 lg:grid-cols-3">
          <div className="grid grid-cols-2 gap-x-3 gap-y-2.5">
            <ErpField label="Series"><input className={erpInputClass} value={header.series} onChange={(event) => setField("series", event.target.value)} /></ErpField>
            <ErpField label="Party Bill No"><input className={erpInputClass} value={header.partyBillNo} onChange={(event) => setField("partyBillNo", event.target.value)} placeholder="Supplier bill no." /></ErpField>
            <ErpField label="Vchr No" className="col-span-2">
              <div className="grid grid-cols-[1fr_1.3fr_1fr] gap-1">
                <input className={`${erpInputClass} font-mono`} value={header.voucherPrefix} onChange={(event) => setField("voucherPrefix", event.target.value)} aria-label="Voucher prefix" />
                <input className={`${erpInputClass} font-mono`} value={header.voucherNo} onChange={(event) => setField("voucherNo", event.target.value)} placeholder="000708" aria-label="Voucher number" />
                <input className={`${erpInputClass} font-mono`} value={header.voucherYear} onChange={(event) => setField("voucherYear", event.target.value)} aria-label="Voucher year" />
              </div>
            </ErpField>
            <ErpField label="Party" className="col-span-2">
              <select className={erpSelectClass} value={header.supplierId} onChange={(event) => setField("supplierId", event.target.value)}>
                <option value="">Select party…</option>
                {purchaseParties.map((party) => <option key={party.id} value={party.id}>{party.name} · {formatHumanLabel(party.party_type)}</option>)}
              </select>
            </ErpField>
          </div>

          <div className="grid grid-cols-2 gap-x-3 gap-y-2.5 lg:border-x lg:border-border/50 lg:px-4">
            <ErpField label="Date"><input type="date" className={erpInputClass} value={header.invoiceDate} onChange={(event) => setField("invoiceDate", event.target.value)} /></ErpField>
            <ErpField label="Accounting Dt"><input type="date" className={erpInputClass} value={header.accountingDate} onChange={(event) => setField("accountingDate", event.target.value)} /></ErpField>
            <ErpField label="Alternative Dt"><input type="date" className={erpInputClass} value={header.alternativeDate} onChange={(event) => setField("alternativeDate", event.target.value)} /></ErpField>
            <ErpField label="Agent"><input className={erpInputClass} value={header.agent} onChange={(event) => setField("agent", event.target.value)} /></ErpField>
          </div>

          <div className="grid grid-cols-2 gap-x-3 gap-y-2.5">
            <ErpField label="Godown">
              <select className={erpSelectClass} value={header.godownId} onChange={(event) => setField("godownId", event.target.value)}>
                {s.locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}
              </select>
            </ErpField>
            <ErpField label="Inventory A/c"><input className={erpInputClass} value={header.inventoryAccount} onChange={(event) => setField("inventoryAccount", event.target.value)} /></ErpField>
            <ErpField label="HSN"><input className={`${erpInputClass} font-mono`} value={header.headerHsn} onChange={(event) => setField("headerHsn", event.target.value)} /></ErpField>
            <ErpField label="Receiving Entity">
              <select className={erpSelectClass} value={header.companyEntityId} onChange={(event) => setField("companyEntityId", event.target.value)}>
                {s.companyEntities.map((entity) => <option key={entity.id} value={entity.id}>{entity.name}</option>)}
              </select>
            </ErpField>
          </div>
        </div>
      </ErpSection>

      <BarcodeEntryBar value={barcodeValue} onChange={setBarcodeValue} onSubmit={submitBarcode} onLookup={submitBarcode} />

      {status && <p className="border-b border-border/60 bg-sageSoft/40 px-3.5 py-1.5 text-xs font-medium text-sageDark">{status}</p>}

      {/* Editable line grid */}
      <div className="flex min-h-[220px] flex-col">
        <EditableTransactionGrid columns={GRID_COLUMNS} minWidth={1420}>
          {lines.map((line, index) => {
            const product = s.products.find((item) => item.id === line.productId);
            return (
              <tr key={line.id} className="hover:bg-surface/40">
                <TransactionGridCell align="center"><span className="text-xs text-muted">{index + 1}</span></TransactionGridCell>
                <TransactionGridCell align="center">
                  <button type="button" onClick={() => copyLine(line.id)} title="Copy line" className="text-muted transition hover:text-sageDark"><Copy size={13} /></button>
                </TransactionGridCell>
                <TransactionGridCell><input data-cell={`${index}:appNo`} className={erpCellClass} value={line.appNo} onChange={(event) => updateLine(line.id, "appNo", event.target.value)} onKeyDown={(event) => gridKeyDown(event, index, "appNo")} /></TransactionGridCell>
                <TransactionGridCell><input data-cell={`${index}:barcode`} className={`${erpCellClass} font-mono`} value={line.barcode} onChange={(event) => updateLine(line.id, "barcode", event.target.value)} onKeyDown={(event) => gridKeyDown(event, index, "barcode")} /></TransactionGridCell>
                <TransactionGridCell>
                  <select data-cell={`${index}:item`} className={erpCellClass} value={line.productId} onChange={(event) => updateLine(line.id, "productId", event.target.value)}>
                    <option value="">Select Master item…</option>
                    {s.products.map((item) => <option key={item.id} value={item.id}>{getProductDisplayCode(item) || item.id} · {item.title}</option>)}
                  </select>
                  {!product && line.productId === "" && <span className="mt-0.5 block text-[10px] text-clay">Link a Master product</span>}
                </TransactionGridCell>
                <TransactionGridCell><input data-cell={`${index}:note`} className={erpCellClass} value={line.note} onChange={(event) => updateLine(line.id, "note", event.target.value)} onKeyDown={(event) => gridKeyDown(event, index, "note")} /></TransactionGridCell>
                <TransactionGridCell><input data-cell={`${index}:hsn`} className={`${erpCellClass} font-mono`} value={line.hsn} onChange={(event) => updateLine(line.id, "hsn", event.target.value)} onKeyDown={(event) => gridKeyDown(event, index, "hsn")} /></TransactionGridCell>
                <TransactionGridCell align="right"><input data-cell={`${index}:quantity`} className={`${erpCellClass} text-right`} inputMode="decimal" value={line.quantity} onChange={(event) => updateLine(line.id, "quantity", event.target.value)} onKeyDown={(event) => gridKeyDown(event, index, "quantity")} /></TransactionGridCell>
                <TransactionGridCell><input data-cell={`${index}:unit`} className={erpCellClass} value={line.unit} onChange={(event) => updateLine(line.id, "unit", event.target.value)} onKeyDown={(event) => gridKeyDown(event, index, "unit")} /></TransactionGridCell>
                <TransactionGridCell align="right"><input data-cell={`${index}:rate`} className={`${erpCellClass} text-right`} inputMode="decimal" value={line.rate} onChange={(event) => updateLine(line.id, "rate", event.target.value)} onKeyDown={(event) => gridKeyDown(event, index, "rate")} /></TransactionGridCell>
                <TransactionGridCell align="right"><input data-cell={`${index}:discount`} className={`${erpCellClass} text-right`} inputMode="decimal" value={line.discount} onChange={(event) => updateLine(line.id, "discount", event.target.value)} onKeyDown={(event) => gridKeyDown(event, index, "discount")} /></TransactionGridCell>
                <TransactionGridCell align="right"><input data-cell={`${index}:gstRate`} className={`${erpCellClass} text-right`} inputMode="decimal" value={line.gstRate} onChange={(event) => updateLine(line.id, "gstRate", event.target.value)} onKeyDown={(event) => gridKeyDown(event, index, "gstRate")} /></TransactionGridCell>
                <TransactionGridCell>
                  <select data-cell={`${index}:godown`} className={erpCellClass} value={line.locationId} onChange={(event) => updateLine(line.id, "locationId", event.target.value)}>
                    {s.locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}
                  </select>
                </TransactionGridCell>
                <TransactionGridCell align="right"><span className="font-mono text-sm">{money(lineAmount(line))}</span></TransactionGridCell>
                <TransactionGridCell align="center"><button type="button" onClick={() => removeLine(line.id)} className="text-muted transition hover:text-clay" aria-label="Remove line"><Trash2 size={13} /></button></TransactionGridCell>
              </tr>
            );
          })}
        </EditableTransactionGrid>
        <button type="button" onClick={addLine} className="border-t border-border/60 bg-surface/50 py-1.5 text-xs font-semibold text-sageDark transition hover:bg-sageSoft/60">
          + Add row <span className="ml-1 font-normal text-muted">(Ctrl+Enter)</span>
        </button>
      </div>

      <TransactionTotalsBar
        items={[
          { label: "Total Qty", value: qtyFmt(totalQty) },
          { label: "PCS", value: qtyFmt(pcsTotal) },
          { label: "MTR", value: qtyFmt(mtrTotal) },
          { label: "Gross Total", value: money(grossTotal), emphasis: true },
        ]}
      />

      {/* Secondary detail tabs */}
      <ErpDetailTabs tabs={DETAIL_TABS} active={detailTab} onChange={setDetailTab} />
      <div className="px-3.5 py-3">
        {detailTab === "billing" && (
          <div className="grid gap-4 lg:grid-cols-[300px_1fr]">
            <div className="space-y-2">
              <label className="flex items-center gap-2 text-sm text-ink"><input type="checkbox" checked={header.reverseCharge} onChange={(event) => setField("reverseCharge", event.target.checked)} /> Reverse Charge Applicable</label>
              <label className="flex items-center gap-2 text-sm text-ink"><input type="checkbox" checked={header.ignoreGst} onChange={(event) => setField("ignoreGst", event.target.checked)} /> Ignore GST Calculation</label>
              <label className="flex items-center gap-2 text-sm text-ink"><input type="checkbox" checked={header.manualGst} onChange={(event) => setField("manualGst", event.target.checked)} /> Manual GST in Billing Terms</label>
              <button type="button" onClick={addCharge} className="mt-1 inline-flex h-8 items-center gap-1.5 rounded-md border border-border/70 bg-card px-3 text-xs font-semibold text-ink transition hover:bg-surface">Auto Fill charge</button>
            </div>
            <div className="space-y-2">
              <ChargesAdjustmentGrid rows={charges} onChange={updateCharge} onAdd={addCharge} onRemove={removeCharge} />
              <div className="flex flex-col items-end gap-1 pt-1 text-sm">
                <div className="flex gap-6"><span className="text-muted">Taxable</span><span className="w-32 text-right font-mono">{money(taxableTotal)}</span></div>
                <div className="flex gap-6"><span className="text-muted">Tax</span><span className="w-32 text-right font-mono">{money(taxTotal)}</span></div>
                <div className="flex gap-6"><span className="text-muted">Charges</span><span className="w-32 text-right font-mono">{money(chargesTotal)}</span></div>
                <div className="flex items-center gap-6"><span className="text-muted">Round Off</span><input className={`${erpInputClass} h-7 w-32 text-right font-mono`} inputMode="decimal" value={header.roundOff} onChange={(event) => setField("roundOff", event.target.value)} /></div>
                <div className="mt-1 flex gap-6 border-t border-border/70 pt-1.5"><span className="font-semibold text-ink">Net Amt</span><span className="w-32 text-right font-mono text-base font-semibold text-ink">{money(netAmount)}</span></div>
              </div>
            </div>
          </div>
        )}

        {detailTab === "adjustment" && (
          <div className="max-w-md space-y-2">
            <ErpField label="Round Off"><input className={`${erpInputClass} font-mono`} inputMode="decimal" value={header.roundOff} onChange={(event) => setField("roundOff", event.target.value)} /></ErpField>
            <p className="text-xs text-muted">Additional charges and discounts are entered as particulars under Billing Terms. Round-off adjusts the final Net Amount.</p>
          </div>
        )}

        {detailTab === "lr" && (
          <div className="grid max-w-3xl gap-x-4 gap-y-2.5 sm:grid-cols-3">
            <ErpField label="Transport"><input className={erpInputClass} value={header.transport} onChange={(event) => setField("transport", event.target.value)} /></ErpField>
            <ErpField label="LR No"><input className={erpInputClass} value={header.lrNo} onChange={(event) => setField("lrNo", event.target.value)} /></ErpField>
            <ErpField label="LR Date"><input type="date" className={erpInputClass} value={header.lrDate} onChange={(event) => setField("lrDate", event.target.value)} /></ErpField>
            <ErpField label="Waybill"><input className={erpInputClass} value={header.waybill} onChange={(event) => setField("waybill", event.target.value)} /></ErpField>
            <ErpField label="Parcels"><input className={erpInputClass} inputMode="numeric" value={header.parcels} onChange={(event) => setField("parcels", event.target.value)} /></ErpField>
            <ErpField label="Weight"><input className={erpInputClass} value={header.weight} onChange={(event) => setField("weight", event.target.value)} /></ErpField>
          </div>
        )}

        {detailTab === "other" && (
          <div className="grid max-w-3xl gap-x-4 gap-y-2.5 sm:grid-cols-2">
            <ErpField label="Supplier GSTIN"><input className={`${erpInputClass} font-mono`} value={header.supplierGstin} onChange={(event) => setField("supplierGstin", event.target.value)} /></ErpField>
            <ErpField label="Buyer GSTIN"><input className={`${erpInputClass} font-mono`} value={header.buyerGstin} onChange={(event) => setField("buyerGstin", event.target.value)} /></ErpField>
            <ErpField label="Remarks / Terms" className="sm:col-span-2"><input className={erpInputClass} value={header.remarks} onChange={(event) => setField("remarks", event.target.value)} /></ErpField>
          </div>
        )}

        {detailTab === "attachment" && (
          <div className="space-y-2">
            <button type="button" onClick={() => invoiceInputRef.current?.click()} className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border/70 bg-card px-3 text-xs font-semibold text-ink transition hover:bg-surface"><FileUp size={14} /> Attach invoice / e-way bill</button>
            {attachments.length ? (
              <ul className="space-y-1">
                {attachments.map((attachment) => (
                  <li key={attachment.name} className="flex items-center justify-between rounded-md border border-border/60 bg-surface/50 px-2.5 py-1.5 text-xs text-ink">
                    <span>{attachment.name}</span>
                    <span className="text-muted">{formatHumanLabel(attachment.mediaType)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-muted">No attachments. Attach the supplier invoice to store it with this voucher.</p>
            )}
          </div>
        )}
      </div>

      <div className="flex-1" />

      {posted && (
        <div className="flex flex-wrap items-center gap-2 border-t border-border/60 bg-sageSoft/40 px-3.5 py-2 text-xs">
          <span className="font-semibold text-sageDark">Posted {posted.purchaseId}</span>
          <Link href={`/print/purchase-entry/${posted.purchaseId}`} className="inline-flex h-7 items-center gap-1.5 rounded-md border border-border/70 bg-card px-2.5 font-semibold text-ink hover:bg-surface"><Printer size={13} /> Print</Link>
          {posted.barcodeProductIds[0] && <Link href={`/print/barcode/${posted.barcodeProductIds[0]}`} className="inline-flex h-7 items-center rounded-md border border-border/70 bg-card px-2.5 font-semibold text-ink hover:bg-surface">Print barcodes</Link>}
        </div>
      )}

      <StickyTransactionFooter>
        <ErpFooterButton onClick={resetForm}><FilePlus2 size={14} /> New</ErpFooterButton>
        <ErpFooterButton onClick={savePurchase} tone="primary" disabled={saving}><Save size={14} /> {saving ? "Saving…" : "Save"}</ErpFooterButton>
        <ErpFooterButton onClick={saveAndNew} disabled={saving}>Save &amp; New</ErpFooterButton>
        <ErpFooterButton onClick={resetForm}><RotateCcw size={14} /> Cancel</ErpFooterButton>
        {posted && <ErpFooterButton onClick={() => window.open(`/print/purchase-entry/${posted.purchaseId}`, "_blank")}><Printer size={14} /> Print</ErpFooterButton>}
        <div className="ml-auto">
          <FormKeyboardShortcuts
            shortcuts={[{ keys: "F4", label: "Barcode" }, { keys: "Ctrl+↵", label: "Add row" }, { keys: "Ctrl+S", label: "Save" }]}
            onSave={savePurchase}
            onNewRow={addLine}
          />
        </div>
      </StickyTransactionFooter>
    </ErpFormShell>
  );
}
