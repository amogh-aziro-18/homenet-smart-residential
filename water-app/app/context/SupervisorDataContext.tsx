import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";
import { runSupervisor } from "../../services/api";

type SupervisorDataContextType = {
  data: any | null;
  loading: boolean;
  lastFetchedAt: number;
  refresh: () => Promise<any | null>;
};

const SupervisorDataContext = createContext<SupervisorDataContextType | undefined>(
  undefined
);

const POLL_MS = 10000;

export function SupervisorDataProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [lastFetchedAt, setLastFetchedAt] = useState(0);

  const refresh = useCallback(async () => {
    try {
      const result = await runSupervisor("latest", "latest");
      setData(result);
      setLastFetchedAt(Date.now());
      return result;
    } catch (e) {
      console.error("Supervisor refresh failed:", e);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setLoading(data == null);
    refresh();
    const interval = setInterval(refresh, POLL_MS);
    return () => clearInterval(interval);
  }, [refresh]);

  return (
    <SupervisorDataContext.Provider
      value={{ data, loading, lastFetchedAt, refresh }}
    >
      {children}
    </SupervisorDataContext.Provider>
  );
}

export function useSupervisorData() {
  const context = useContext(SupervisorDataContext);
  if (!context) {
    throw new Error("useSupervisorData must be used within SupervisorDataProvider");
  }
  return context;
}

export default function SupervisorDataContextRoute() {
  return null;
}
