// The adapter list. Provider agents add one import + register line here and touch nothing else in lib/research.
import { registerAdapter } from "../registry";
import { metaAds } from "./meta-ads";
import { fileUpload } from "./file-upload";
import { syntheticLedger } from "./synthetic-ledger";
import { shopify } from "./shopify";
import { razorpay } from "./razorpay";
import { syntheticStorefront } from "./synthetic-storefront";
import { shiprocket, syntheticShiprocket } from "./shiprocket";
import { delhivery, delhiveryStaging, syntheticDelhivery } from "./delhivery";
import { tallyResearch } from "./tally";
import { zohoResearchAdapters } from "./zoho";

registerAdapter(fileUpload);
registerAdapter(metaAds);
registerAdapter(shiprocket);
registerAdapter(delhivery);
registerAdapter(delhiveryStaging);
registerAdapter(tallyResearch);
zohoResearchAdapters.forEach(registerAdapter);
// Synthetic providers exist for local verification only.
if (process.env.NODE_ENV !== "production" || process.env.RESEARCH_ENABLE_SYNTHETIC === "1") {
  registerAdapter(syntheticStorefront);
  registerAdapter(syntheticLedger);
  registerAdapter(syntheticShiprocket);
  registerAdapter(syntheticDelhivery);
}
registerAdapter(shopify);
registerAdapter(razorpay);
