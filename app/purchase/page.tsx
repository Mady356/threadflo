"use client";

import { BarChart3, FileText, PackagePlus, ReceiptText, RotateCcw, WalletCards } from "lucide-react";
import { ModuleLandingPage } from "@/components/os/ModuleLandingPage";
import { useOSStore } from "@/lib/os-store";

export default function PurchaseLandingPage() {
  const s = useOSStore();
  return <ModuleLandingPage title="Purchase" subtabs={[
    { name: "Inventory Master", href: "/purchase/inventory-master", icon: PackagePlus, count: s.products.length, description: "Item intake, photos, codes, and barcodes" },
    { name: "Purchases", href: "/purchase/purchases", icon: ReceiptText, count: s.purchases.length, description: "Purchase entries and supplier invoices" },
    { name: "Purchase Returns", href: "/purchase/purchase-returns", icon: RotateCcw, count: s.purchaseReturns.length, description: "Returns against supplier entries" },
    { name: "Debit Notes", href: "/purchase/debit-notes", icon: WalletCards, count: s.debitCreditNotes.filter((n) => n.note_type === "debit").length, description: "Supplier debit adjustments" },
    { name: "Credit Notes", href: "/purchase/credit-notes", icon: FileText, count: s.debitCreditNotes.filter((n) => n.note_type === "credit").length, description: "Credit adjustments and records" },
    { name: "Analysis", href: "/purchase/analysis", icon: BarChart3, count: s.purchases.filter((p) => p.status !== "confirmed").length, description: "Supplier volume, returns, prices, reorders" },
  ]} />;
}
