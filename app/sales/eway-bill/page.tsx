import { Suspense } from "react";
import { notFound } from "next/navigation";
import { EwayBillPage } from "@/components/threadflo/eway/EwayBill";
export default function Page() { if (process.env.THREADFLO_EWAY_FILE !== "on") notFound(); return <Suspense fallback={null}><EwayBillPage /></Suspense>; }
