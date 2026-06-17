"use client";

import { PackagePlus, ReceiptText, RotateCcw } from "lucide-react";
import { ModuleLandingPage } from "@/components/os/ModuleLandingPage";
import { useOSStore } from "@/lib/os-store";

export default function PurchaseLandingPage() {
  const s = useOSStore();
  return <ModuleLandingPage title="Purchase" subtabs={[
    { name: "Inventory Master", href: "/purchase/inventory-master", icon: PackagePlus, count: s.products.length, description: "Item intake, photos, codes, and barcodes" },
    { name: "Purchases", href: "/purchase/purchases", icon: ReceiptText, count: s.purchases.length, description: "Purchase entries and supplier invoices" },
    { name: "Purchase Returns", href: "/purchase/purchase-returns", icon: RotateCcw, count: s.purchaseReturns.length, description: "Returns against supplier entries" },
  ]} />;
}
