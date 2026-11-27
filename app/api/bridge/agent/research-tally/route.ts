import { authenticateDevice } from "@/lib/bridge/service";
import { tallyResearchRoute } from "@/lib/bridge/tally-research-service";

export const dynamic = "force-dynamic";
export const POST = tallyResearchRoute("device", authenticateDevice);
