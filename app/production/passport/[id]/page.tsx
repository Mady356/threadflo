"use client";

import { use } from "react";
import { ProductionPassportView } from "@/components/master/ProductionPassportWorkspace";

export default function ProductionPassportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <ProductionPassportView productId={id} />;
}
