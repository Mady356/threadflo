import {
  DEFAULT_PHASE,
  MODULE_FIRST_PHASE,
  MODULE_METADATA,
  PHASES,
  ROUTE_MODULE_MAP,
  parsePhaseId,
  type FeatureId,
  type ModuleId,
  type ModuleStatusLabel,
  type PhaseConfig,
  type PhaseId,
} from "@/src/config/phases";

export function getEnvPhase(): PhaseId {
  if (typeof process !== "undefined") {
    // Prefer legacy SATVASEEKR_* (deployed envs); optional THREADFLO_* alias.
    return parsePhaseId(process.env.NEXT_PUBLIC_SATVASEEKR_PHASE || process.env.NEXT_PUBLIC_THREADFLO_PHASE);
  }
  return DEFAULT_PHASE;
}

export function getCurrentPhaseConfig(phaseId?: PhaseId): PhaseConfig {
  const id = phaseId ?? getEnvPhase();
  return PHASES[id];
}

export function isModuleEnabled(moduleName: ModuleId, phaseId?: PhaseId): boolean {
  const config = getCurrentPhaseConfig(phaseId);
  return config.visibleModules.includes(moduleName);
}

export function isFeatureEnabled(featureName: FeatureId, phaseId?: PhaseId): boolean {
  const config = getCurrentPhaseConfig(phaseId);
  return config.enabledFeatures.includes(featureName);
}

export function getModuleForPath(pathname: string): ModuleId {
  const sorted = [...ROUTE_MODULE_MAP].sort((a, b) => b.prefix.length - a.prefix.length);
  for (const { prefix, module: routeModule } of sorted) {
    if (prefix === "/" && pathname === "/") return routeModule;
    if (prefix !== "/" && (pathname === prefix || pathname.startsWith(`${prefix}/`))) return routeModule;
  }
  return "home";
}

export function isPathEnabled(pathname: string, phaseId?: PhaseId): boolean {
  const routeModule = getModuleForPath(pathname);
  return isModuleEnabled(routeModule, phaseId);
}

export function getModuleStatusLabel(moduleId: ModuleId, phaseId?: PhaseId): ModuleStatusLabel {
  const phase = phaseId ?? getEnvPhase();
  const meta = MODULE_METADATA[moduleId];

  if (meta.maturity === "prototype" || moduleId === "insights") {
    if (phase === "internal") return "internal_only";
    if (!isModuleEnabled(moduleId, phase)) return "coming_next_phase";
    return "needs_setup";
  }

  if (isModuleEnabled(moduleId, phase)) {
    if (meta.maturity === "pilot_ready" || meta.maturity === "production_ready") return "ready_for_pilot";
    if (meta.maturity === "demo") return "ready_for_pilot";
    return "needs_setup";
  }

  const firstPhase = MODULE_FIRST_PHASE[moduleId];
  if (firstPhase && firstPhase !== phase) return "coming_next_phase";
  return "disabled_in_phase";
}

export function getNavItems(phaseId?: PhaseId) {
  const phase = phaseId ?? getEnvPhase();
  const items = [
    { href: "/", label: "Home", module: "home" as ModuleId },
    { href: "/messages", label: "Messages", module: "messages" as ModuleId },
    { href: "/purchase", label: "Purchase", module: "inward" as ModuleId },
    { href: "/production", label: "Production", module: "production" as ModuleId },
    { href: "/sales", label: "Sales", module: "retail" as ModuleId },
    { href: "/profiles", label: "Profiles", module: "settings" as ModuleId },
    { href: "/inventory", label: "Inventory", module: "inventory" as ModuleId },
    { href: "/accounting", label: "Accounting", module: "accounting" as ModuleId },
    { href: "/settings", label: "Settings", module: "settings" as ModuleId },
  ];

  const config = getCurrentPhaseConfig(phase);
  return items.filter((item) => config.visibleModules.includes(item.module));
}

export const PREVIEW_STORAGE_KEY = "satvaseekr_phase_preview";

export function getActivePhaseForEvents(envPhase?: PhaseId, previewPhase?: PhaseId | null): string {
  if (envPhase === "internal" && previewPhase) return previewPhase;
  return envPhase ?? getEnvPhase();
}

/** Synchronous client-side phase for event tagging (reads localStorage preview in internal mode). */
export function getClientActivePhase(): string {
  const env = getEnvPhase();
  if (typeof window === "undefined") return env;
  if (env !== "internal") return env;
  const preview = localStorage.getItem(PREVIEW_STORAGE_KEY);
  if (preview && preview in PHASES) return preview;
  return env;
}
