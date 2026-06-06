"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import {
  DEFAULT_PHASE,
  MODULE_METADATA,
  PHASES,
  type FeatureId,
  type ModuleId,
  type ModuleMetadata,
  type PhaseConfig,
  type PhaseId,
} from "@/src/config/phases";
import {
  getActivePhaseForEvents,
  getEnvPhase,
  getModuleStatusLabel,
  isFeatureEnabled,
  isModuleEnabled,
  isPathEnabled,
  getModuleForPath,
  PREVIEW_STORAGE_KEY,
} from "@/lib/phase-utils";

type PhaseContextValue = {
  envPhase: PhaseId;
  effectivePhase: PhaseId;
  previewPhase: PhaseId | null;
  config: PhaseConfig;
  isInternalMode: boolean;
  canPreviewPhases: boolean;
  setPreviewPhase: (phase: PhaseId | null) => void;
  isModuleEnabled: (module: ModuleId) => boolean;
  isFeatureEnabled: (feature: FeatureId) => boolean;
  isPathEnabled: (pathname: string) => boolean;
  getModuleForPath: (pathname: string) => ModuleId;
  getModuleStatus: (module: ModuleId) => ReturnType<typeof getModuleStatusLabel>;
  getModuleMetadata: (module: ModuleId) => ModuleMetadata;
  activePhaseTag: string;
};

const PhaseCtx = createContext<PhaseContextValue | null>(null);

export function PhaseProvider({ children }: { children: React.ReactNode }) {
  const envPhase = getEnvPhase();
  const [previewPhase, setPreviewPhaseState] = useState<PhaseId | null>(null);
  useEffect(() => {
    if (envPhase === "internal") {
      const stored = localStorage.getItem(PREVIEW_STORAGE_KEY);
      if (stored && stored in PHASES) setPreviewPhaseState(stored as PhaseId);
    }
  }, [envPhase]);

  const setPreviewPhase = useCallback(
    (phase: PhaseId | null) => {
      if (envPhase !== "internal") return;
      setPreviewPhaseState(phase);
      if (phase) localStorage.setItem(PREVIEW_STORAGE_KEY, phase);
      else localStorage.removeItem(PREVIEW_STORAGE_KEY);
    },
    [envPhase]
  );

  const effectivePhase = envPhase === "internal" && previewPhase ? previewPhase : envPhase;
  const config = PHASES[effectivePhase];
  const isInternalMode = envPhase === "internal";
  const canPreviewPhases = envPhase === "internal";

  const value = useMemo<PhaseContextValue>(
    () => ({
      envPhase,
      effectivePhase,
      previewPhase: envPhase === "internal" ? previewPhase : null,
      config,
      isInternalMode,
      canPreviewPhases,
      setPreviewPhase,
      isModuleEnabled: (module) => isModuleEnabled(module, effectivePhase),
      isFeatureEnabled: (feature) => isFeatureEnabled(feature, effectivePhase),
      isPathEnabled: (pathname) => isPathEnabled(pathname, effectivePhase),
      getModuleForPath,
      getModuleStatus: (module) => getModuleStatusLabel(module, effectivePhase),
      getModuleMetadata: (module) => MODULE_METADATA[module],
      activePhaseTag: getActivePhaseForEvents(envPhase, previewPhase),
    }),
    [envPhase, effectivePhase, previewPhase, config, setPreviewPhase, isInternalMode, canPreviewPhases]
  );

  return <PhaseCtx.Provider value={value}>{children}</PhaseCtx.Provider>;
}

export function usePhase() {
  const ctx = useContext(PhaseCtx);
  if (!ctx) throw new Error("usePhase must be used inside PhaseProvider");
  return ctx;
}

export function useEffectivePhase(): PhaseId {
  return usePhase().effectivePhase;
}

export { DEFAULT_PHASE, type PhaseId, type ModuleId, type FeatureId };
