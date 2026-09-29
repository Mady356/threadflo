import { Suspense } from "react";
import { SalesWorkspace } from "@/components/threadflo/sales/SalesWorkspace";
export default function Page() { return <Suspense fallback={null}><SalesWorkspace /></Suspense>; }
