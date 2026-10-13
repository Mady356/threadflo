import {Suspense} from 'react';
import {ColourInventory} from '@/components/threadflo/ColourInventory';
export default function Page(){return <Suspense fallback={<p>Loading inventory…</p>}><ColourInventory/></Suspense>;}
