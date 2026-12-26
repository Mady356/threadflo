import { Suspense } from "react";
import { PicksAnswers } from "@/components/threadflo/sales/Picks";
export default function Page() { return <Suspense fallback={null}><PicksAnswers /></Suspense>; }
