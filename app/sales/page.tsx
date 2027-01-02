import {Suspense} from 'react';
import {SalesWorkspace} from '@/components/threadflo/sales/SalesWorkspace';
import {voiceOn} from '@/lib/voice/release';
export default function Page(){return <Suspense fallback={null}><SalesWorkspace ewayBill={process.env.THREADFLO_EWAY_FILE === "on"} voice={voiceOn()}/></Suspense>;}
