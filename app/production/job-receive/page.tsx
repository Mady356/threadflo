import { Suspense } from "react";
import { VoucherForm } from "@/components/threadflo/VoucherForm";
export default function Page() { return <Suspense fallback={null}><VoucherForm formKey="jr" /></Suspense>; }
