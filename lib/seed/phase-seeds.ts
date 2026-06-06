/**
 * Phase-scoped demo data definitions for seed scripts.
 */
import * as os from "../os-data";

export type PhaseSeedProfile = {
  phase: string;
  description: string;
  includes: string[];
  data: Record<string, number>;
};

const fullCounts: Record<string, number> = {
  companyEntities: os.companyEntities.length,
  users: os.users.length,
  parties: os.parties.length,
  locations: os.locations.length,
  products: os.products.length,
  media: os.media.length,
  purchases: os.purchases.length,
  purchaseLines: os.purchaseLines.length,
  inventoryUnits: os.inventoryUnits.length,
  movements: os.movements.length,
  legacy: os.legacy.length,
  accounting: os.accounting.length,
  designs: os.designs.length,
  khakas: os.khakas.length,
  jobs: os.jobs.length,
  qcRecords: os.qcRecords.length,
  saleEntries: os.saleEntries.length,
  saleLines: os.saleLines.length,
  interactions: os.interactions.length,
  orders: os.orders.length,
  boards: os.boards.length,
  boardMessages: os.boardMessages.length,
  rawEvents: os.rawEvents.length,
  activity: os.activity.length,
};

const phase1Data: Record<string, number> = {
  companyEntities: fullCounts.companyEntities,
  users: fullCounts.users,
  parties: fullCounts.parties,
  locations: fullCounts.locations,
  products: fullCounts.products,
  media: fullCounts.media,
  purchases: fullCounts.purchases,
  purchaseLines: fullCounts.purchaseLines,
  inventoryUnits: fullCounts.inventoryUnits,
  movements: fullCounts.movements,
  legacy: fullCounts.legacy,
  accounting: fullCounts.accounting,
  rawEvents: fullCounts.rawEvents,
  activity: fullCounts.activity,
};

export const PHASE_SEED_PROFILES: Record<string, PhaseSeedProfile> = {
  phase1: {
    phase: "phase1",
    description: "Inward + Inventory pilot: purchases, products, inventory, legacy, basic accounting",
    includes: ["purchases", "products", "media", "inventory", "movements", "legacy", "accounting", "parties", "locations"],
    data: phase1Data,
  },
  phase2: {
    phase: "phase2",
    description: "Phase 1 plus production, khaka, QC, WIP jobs",
    includes: [...Object.keys(phase1Data), "designs", "khakas", "jobs", "qcRecords"],
    data: { ...phase1Data, designs: fullCounts.designs, khakas: fullCounts.khakas, jobs: fullCounts.jobs, qcRecords: fullCounts.qcRecords },
  },
  phase3: {
    phase: "phase3",
    description: "Phase 2 plus retail sales, customer interactions",
    includes: [],
    data: {},
  },
  phase4: {
    phase: "phase4",
    description: "Phase 3 plus message boards and orders",
    includes: [],
    data: {},
  },
  phase5: {
    phase: "phase5",
    description: "Full OS demo data",
    includes: ["all OS entities"],
    data: fullCounts,
  },
};

// Fix phase3/4 data after object creation
PHASE_SEED_PROFILES.phase3.data = {
  ...PHASE_SEED_PROFILES.phase2.data,
  saleEntries: fullCounts.saleEntries,
  saleLines: fullCounts.saleLines,
  interactions: fullCounts.interactions,
};
PHASE_SEED_PROFILES.phase3.includes = [
  ...PHASE_SEED_PROFILES.phase2.includes,
  "saleEntries", "interactions",
];
PHASE_SEED_PROFILES.phase4.data = {
  ...PHASE_SEED_PROFILES.phase3.data,
  boards: fullCounts.boards,
  boardMessages: fullCounts.boardMessages,
  orders: fullCounts.orders,
};
PHASE_SEED_PROFILES.phase4.includes = [
  ...PHASE_SEED_PROFILES.phase3.includes,
  "boards", "boardMessages", "orders",
];
