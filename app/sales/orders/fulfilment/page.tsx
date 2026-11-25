import {Suspense} from 'react';
import {SalesOrderFulfilment} from '@/components/threadflo/sales/SalesOrderFulfilment';
export default function Page(){return <Suspense fallback={null}><SalesOrderFulfilment/></Suspense>;}
