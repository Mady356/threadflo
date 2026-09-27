import { experimentalIntelligenceDecision } from "@/lib/intelligence/flags";
import { getAppEnvironment } from "@/lib/server/environment";

/** Server authority for evaluation, training export, and the reliability screen. */
export function experimentalIntelligenceEnabled() {
  return experimentalIntelligenceDecision(process.env.THREADFLO_EXPERIMENTAL_INTELLIGENCE, getAppEnvironment());
}
