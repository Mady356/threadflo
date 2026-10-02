import { Suspense } from "react";
import { VoucherForm } from "@/components/threadflo/VoucherForm";
import { PURCHASE_RETURN_VISIBLE } from '@/lib/threadflo/purchase-entry';
import Link from 'next/link';
export default function Page() { return PURCHASE_RETURN_VISIBLE ? <Suspense fallback={null}><VoucherForm formKey="pr" /></Suspense> : <section className="tf-screen"><h1>Purchase returns are hidden for now</h1><Link className="tf-button" href="/purchase">Back to Purchase</Link></section>; }
