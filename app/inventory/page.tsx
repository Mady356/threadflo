"use client";

import { ArrowRightLeft, Boxes, Clock3, MapPinned, PackageSearch } from "lucide-react";
import { ModuleLandingPage } from "@/components/os/ModuleLandingPage";
import { useOSStore } from "@/lib/os-store";

export default function InventoryLandingPage() {
  const s = useOSStore();
  return <ModuleLandingPage title="Inventory" subtabs={[
    { name: "Overview", href: "/inventory/overview", icon: MapPinned, count: s.inventoryUnits.reduce((sum, unit) => sum + unit.quantity, 0), description: "Stock, WIP, transit, damaged, needs review" },
    { name: "Stock", href: "/inventory/stock", icon: Boxes, count: s.inventoryUnits.filter((unit) => unit.status !== "sold").length, description: "Search and locate stock" },
    { name: "WIP", href: "/inventory/wip", icon: Clock3, count: s.jobs.filter((job) => !["completed", "cancelled"].includes(job.status)).length, description: "Work-in-progress inventory" },
    { name: "Movements", href: "/inventory/movements", icon: ArrowRightLeft, count: s.movements.length, description: "Append-only movement history" },
    { name: "Product Passport", href: "/inventory/product-passport", icon: PackageSearch, count: s.products.length, description: "Search and open product life story" },
  ]} />;
}
