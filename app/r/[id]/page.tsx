import { Suspense } from "react";
import { VoucherForm } from "@/components/threadflo/VoucherForm";
export default async function Page({params}:{params:Promise<{id:string}>}) { const {id}=await params; return <Suspense fallback={null}><VoucherForm recordId={id} /></Suspense>; }
