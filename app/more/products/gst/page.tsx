import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ItemGst } from "@/components/threadflo/gst/ItemGst";
import { gstSetupOn } from "@/lib/tax/item-gst-switch";

export default function Page() {
  if (!gstSetupOn()) notFound();
  return <Suspense fallback={null}><ItemGst /></Suspense>;
}
