import { Suspense } from "react";
import { AddWaybill } from "@/components/threadflo/sales/AddWaybill";
/** Opened from a sent online order while "Follow parcels" is on. The server answers "not found" otherwise. */
export default function Page() { return <Suspense fallback={null}><AddWaybill /></Suspense>; }
