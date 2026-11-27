// The adapter list. Provider agents add one import + register line here and touch nothing else in lib/research.
import { registerAdapter } from "../registry";
import { fileUpload } from "./file-upload";
import { syntheticLedger } from "./synthetic-ledger";
import { syntheticStorefront } from "./synthetic-storefront";
import { tallyResearch } from "./tally"; // Agent 2 (INT-RESEARCH-04)
import { zohoResearchAdapters } from "./zoho"; // Agent 2 (INT-RESEARCH-04)

registerAdapter(fileUpload);
registerAdapter(tallyResearch);
zohoResearchAdapters.forEach(registerAdapter);
// Synthetic providers exist for local verification only.
if (process.env.NODE_ENV !== "production" || process.env.RESEARCH_ENABLE_SYNTHETIC === "1") {
  registerAdapter(syntheticStorefront);
  registerAdapter(syntheticLedger);
}
