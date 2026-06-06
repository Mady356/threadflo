/**
 * Public API for phase gating — re-exports config and helpers.
 */
export {
  PHASES,
  MODULE_METADATA,
  ROUTE_MODULE_MAP,
  DEFAULT_PHASE,
  VALID_PHASES,
  parsePhaseId,
  type PhaseId,
  type ModuleId,
  type FeatureId,
  type PhaseConfig,
  type ModuleMetadata,
  type ChecklistItem,
} from "@/src/config/phases";

export {
  getEnvPhase,
  getCurrentPhaseConfig,
  isModuleEnabled,
  isFeatureEnabled,
  getModuleForPath,
  isPathEnabled,
  getModuleStatusLabel,
  getNavItems,
  getClientActivePhase,
  getActivePhaseForEvents,
} from "@/lib/phase-utils";
