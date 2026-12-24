import { Suspense } from 'react';
import { OnlineOrderDetails } from '@/components/threadflo/sales/OnlineOrders';
export default function Page() { return <Suspense fallback={null}><OnlineOrderDetails /></Suspense>; }
