import React, { createContext, useCallback, useContext, useMemo, useState } from "react";

export type ViewMode = "latest" | "worst";
export type ViewModeLabel = "live" | "scenario";

interface ModeContextType {
  tankViewMode: ViewMode;
  setTankViewMode: React.Dispatch<React.SetStateAction<ViewMode>>;
  pumpViewMode: ViewMode;
  setPumpViewMode: React.Dispatch<React.SetStateAction<ViewMode>>;
  viewMode: ViewModeLabel;
  setViewMode: (mode: ViewModeLabel) => void;
}

const ModeContext = createContext<ModeContextType | undefined>(undefined);

export function ModeProvider({ children }: { children: React.ReactNode }) {
  const [tankViewMode, setTankViewMode] = useState<ViewMode>("latest");
  const [pumpViewMode, setPumpViewMode] = useState<ViewMode>("latest");

  const viewMode: ViewModeLabel =
    tankViewMode === "worst" && pumpViewMode === "worst" ? "scenario" : "live";

  const setViewMode = useCallback((mode: ViewModeLabel) => {
    if (mode === "scenario") {
      setTankViewMode("worst");
      setPumpViewMode("worst");
    } else {
      setTankViewMode("latest");
      setPumpViewMode("latest");
    }
  }, []);

  const value = useMemo(
    () => ({
      tankViewMode,
      setTankViewMode,
      pumpViewMode,
      setPumpViewMode,
      viewMode,
      setViewMode,
    }),
    [tankViewMode, pumpViewMode, viewMode, setViewMode]
  );

  return <ModeContext.Provider value={value}>{children}</ModeContext.Provider>;
}

export function useMode() {
  const context = useContext(ModeContext);
  if (!context) {
    throw new Error("useMode must be used within ModeProvider");
  }
  return context;
}

export default function ModeContextRoute() {
  return null;
}
