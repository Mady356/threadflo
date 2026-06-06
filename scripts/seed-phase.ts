import { PHASE_SEED_PROFILES } from "../lib/seed/phase-seeds";

const phase = process.argv[2]?.replace(/^phase/, "phase") ?? "phase1";
const normalized = phase.startsWith("phase") ? phase : `phase${phase}`;

const profile = PHASE_SEED_PROFILES[normalized];
if (!profile) {
  console.error(`Unknown phase: ${normalized}. Use phase1, phase2, phase3, phase4, or phase5.`);
  process.exit(1);
}

console.log(`\nSatvaseekr seed profile: ${profile.phase}`);
console.log(profile.description);
console.log("\nIncluded entity groups:", profile.includes.join(", "));
console.log("\nEntity counts:");
console.log(JSON.stringify(profile.data, null, 2));
console.log("\nTo load this data in the app, set NEXT_PUBLIC_SATVASEEKR_PHASE=" + normalized.replace("phase", "phase") + " and use in-memory os-data.ts seed.");
console.log("Note: Current app loads full os-data.ts on mount. Phase seeds document scope for demo prep.\n");
