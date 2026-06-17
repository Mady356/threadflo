"use client";

import { PackagePlus } from "lucide-react";
import { ModuleLandingPage } from "@/components/os/ModuleLandingPage";
import { useOSStore } from "@/lib/os-store";

export default function PurchaseLandingPage() {
  const s = useOSStore();
  return <ModuleLandingPage title="Purchase" subtabs={[
    { name: "Inventory Master", href: "/purchase/inventory-master", icon: PackagePlus, count: s.products.length, description: "Item intake, photos, codes, documents" },
  ]} />;
}
