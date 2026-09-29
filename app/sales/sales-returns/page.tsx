import { Suspense } from "react";
import { SalesReturns } from "@/components/threadflo/sales/SalesReturns";
export default function Page() { return <Suspense fallback={null}><SalesReturns /></Suspense>; }
