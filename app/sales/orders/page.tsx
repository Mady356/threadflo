import {Suspense} from 'react';
import {SalesOrders} from '@/components/threadflo/sales/SalesOrders';
export default function Page(){return <Suspense fallback={null}><SalesOrders/></Suspense>;}
