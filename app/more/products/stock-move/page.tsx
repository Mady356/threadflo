import { Suspense } from "react";
import { StockMoveWorkspace } from "@/components/threadflo/StockMoveWorkspace";
export default function Page(){return <Suspense fallback={<p>Opening stock movement…</p>}><StockMoveWorkspace/></Suspense>;}
