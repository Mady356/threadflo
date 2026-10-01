import { Suspense } from "react";
import {ProductionWorkspace} from '@/components/threadflo/production/ProductionWorkspace';
export default function Page() { return <Suspense fallback={null}><ProductionWorkspace entry="receive" /></Suspense>; }
