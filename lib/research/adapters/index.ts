// The adapter list. Provider agents add one import + register line here and touch nothing else in lib/research.
import { registerAdapter } from "../registry";
import { fileUpload } from "./file-upload";
import { syntheticLedger } from "./synthetic-ledger";
import { shopify } from "./shopify";
import { razorpay } from "./razorpay";
import { syntheticStorefront } from "./synthetic-storefront";

registerAdapter(fileUpload);
// Synthetic providers exist for local verification only.
if (process.env.NODE_ENV !== "production" || process.env.RESEARCH_ENABLE_SYNTHETIC === "1") {
  registerAdapter(syntheticStorefront);
  registerAdapter(syntheticLedger);
}

// Commerce fixtures are available only in explicit local research mode.
if (process.env.NODE_ENV !== "production" && process.env.RESEARCH_SIMULATORS === "1") {
  registerAdapter(shopify);
  registerAdapter(razorpay);
}
