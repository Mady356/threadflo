import { Suspense } from "react";
import {ProductionWorkspace} from '@/components/threadflo/production/ProductionWorkspace';
import { voiceOn } from '@/lib/voice/release';
export default function Page() { return <Suspense fallback={null}><ProductionWorkspace entry="receive" voice={voiceOn()} /></Suspense>; }
