import { Suspense } from 'react';
import { OnlineOrders } from '@/components/threadflo/sales/OnlineOrders';
export default function Page() { return <Suspense fallback={null}><OnlineOrders /></Suspense>; }
