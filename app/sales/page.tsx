"use client";

import { BarChart3, HeartHandshake, MessageCircleHeart, PackageSearch, ReceiptText, RotateCcw, Scissors, ShieldCheck } from "lucide-react";
import { ModuleLandingPage } from "@/components/os/ModuleLandingPage";
import { useOSStore } from "@/lib/os-store";

export default function SalesLandingPage() {
  const s = useOSStore();
  const sellableCount = s.products.filter((product) => ["ready_for_sale", "finished_good"].includes(s.getCurrentProductVersion(product.id)?.stage || "") && product.status !== "sold").length;
  return <ModuleLandingPage title="Sales" subtabs={[
    { name: "Catalogue", href: "/sales/catalogue", icon: PackageSearch, count: sellableCount, description: "Photo-first selling catalogue" },
    { name: "Record Sale", href: "/sales/record-sale", icon: ReceiptText, count: s.saleEntries.length, description: "Sale entry, stock update, accounting" },
    { name: "Alterations / Customization", href: "/sales/alterations", icon: Scissors, count: s.alterationRequests.length, description: "Customer alteration and custom requests" },
    { name: "Sales Returns", href: "/sales/sales-returns", icon: RotateCcw, count: s.salesReturns.length, description: "Returns, condition, refund, inventory impact" },
    { name: "Discount Approval", href: "/sales/discount-approval", icon: ShieldCheck, count: s.saleEntries.filter((sale) => sale.discount_total > 0 && !["approved", "rejected"].includes(sale.discount_approval_status || "requested")).length, description: "Owner review for discounts" },
    { name: "Customer Feedback", href: "/sales/customer-feedback", icon: MessageCircleHeart, count: s.interactions.length, description: "Liked, rejected, requested variations" },
    { name: "Analysis", href: "/sales/analysis", icon: BarChart3, count: s.interactions.filter((i) => i.interaction_type === "rejected").length, description: "Shown vs sold, rejection reasons, occasions" },
  ]} />;
}
