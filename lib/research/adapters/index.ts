// The adapter list. Provider agents add one import + register line here and touch nothing else in lib/research.
import { registerAdapter } from "../registry";
import { fileUpload } from "./file-upload";
import { syntheticLedger } from "./synthetic-ledger";
import { syntheticStorefront } from "./synthetic-storefront";
import { shiprocket } from "./shiprocket";
import { delhivery } from "./delhivery";

registerAdapter(fileUpload);
// Synthetic providers exist for local verification only.
if (process.env.NODE_ENV !== "production" || process.env.RESEARCH_ENABLE_SYNTHETIC === "1") {
  registerAdapter(syntheticStorefront);
  registerAdapter(syntheticLedger);
  registerAdapter(shiprocket);
  registerAdapter(delhivery);
}
