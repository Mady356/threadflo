import { Suspense } from "react";
import { SalesWorkspace } from "@/components/threadflo/sales/SalesWorkspace";
export default function Page() { return <Suspense fallback={null}><SalesWorkspace ewayBill={process.env.THREADFLO_EWAY_FILE === "on"} /></Suspense>; }
