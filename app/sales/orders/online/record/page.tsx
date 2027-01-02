import { Suspense } from 'react';
import { OnlineOrderSale } from '@/components/threadflo/sales/OnlineOrderSale';
export default function Page() { return <Suspense fallback={null}><OnlineOrderSale /></Suspense>; }
