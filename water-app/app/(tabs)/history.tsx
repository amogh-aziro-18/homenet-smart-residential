import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  RefreshControl,
} from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import {
  formatPumpTankLabel,
  formatPumpRowSummary,
  getTankSnapshotRows,
  getTasksHistory,
  summarizeStorageStates,
  sortMaintenanceByRisk,
  getSortedTankInsights,
} from "../../services/api";
import { useSupervisorData } from "../context/SupervisorDataContext";
type TaskRow = {
  task_id?: string;
  title?: string;
  description?: string;
  priority?: string;
  status?: string;
  asset_id?: string;
  sla_hours?: number;
  created_at?: string;
};

const PRIORITY_COLORS: Record<string, string> = {
  CRITICAL: "#ef4444",
  HIGH: "#f59e0b",
  MEDIUM: "#eab308",
  LOW: "#22c55e",
};

function taskTimeLabel(value?: string): string {
  if (!value) return "Just now";
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return "Just now";
  return dt.toLocaleString([], { hour: "2-digit", minute: "2-digit" });
}

function toPharmaCopy(value: string): string {
  return value
    .replace(/Inspect Pump/gi, "Inspect Equipment")
    .replace(/Schedule tanker refill/gi, "Schedule Material Refill");
}

function dedupeTasks(list: TaskRow[]): TaskRow[] {
  const seen = new Set<string>();
  return list.filter((t) => {
    const id = String(t?.task_id || "");
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

function statusTone(status?: string): string {
  const s = String(status || "").toUpperCase();
  return s === "OPEN" ? "#ef4444" : "#22c55e";
}

export default function History() {
  const { data: snapshot, loading: supervisorLoading, refresh, lastFetchedAt } =
    useSupervisorData();

  const [persistedTasks, setPersistedTasks] = useState<TaskRow[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [tasksLoading, setTasksLoading] = useState(true);

  const loadPersistedTasks = useCallback(async () => {
    try {
      const taskData = await getTasksHistory(100);
      setPersistedTasks(Array.isArray(taskData) ? taskData : []);
    } catch (e) {
      console.error("Failed to load task history:", e);
      setPersistedTasks([]);
    } finally {
      setTasksLoading(false);
    }
  }, []);

  useEffect(() => {
    loadPersistedTasks();
  }, [loadPersistedTasks, lastFetchedAt]);

  const onRefresh = async () => {
    setRefreshing(true);
    await refresh();
    await loadPersistedTasks();
    setRefreshing(false);
  };

  const loading = supervisorLoading && !snapshot;
  const sortedInsightTanks = snapshot ? getSortedTankInsights(snapshot) : [];
  const tankRows = snapshot
    ? getTankSnapshotRows({ ...snapshot, multi_tank_insights: sortedInsightTanks })
    : [];
  const pumpRows = snapshot?.multi_pump_insights || [];
  const maintenanceRows = snapshot ? sortMaintenanceByRisk(snapshot.multi_maintenance || []) : [];
  const storageSummary = snapshot
    ? summarizeStorageStates(snapshot.multi_tank_insights || [])
    : "Awaiting data";

  const currentRunTasks = useMemo(
    () =>
      dedupeTasks([
        ...(snapshot?.created_tasks || []),
        ...(snapshot?.tasks || []),
      ]),
    [snapshot]
  );

  const runIds = new Set(currentRunTasks.map((t) => String(t.task_id)));
  const historicalTasks = persistedTasks.filter(
    (t) => t?.task_id && !runIds.has(String(t.task_id))
  );

  if (loading) {
    return (
      <LinearGradient colors={["#0ea5e9", "#e0f2fe"]} style={styles.loadingWrap}>
        <ActivityIndicator size="large" color="#ffffff" />
        <Text style={styles.loadingText}>Loading operations history...</Text>
      </LinearGradient>
    );
  }

  const renderTaskCard = (task: TaskRow) => {
    const priority = String(task.priority || "LOW").toUpperCase();
    const priorityColor = PRIORITY_COLORS[priority] || PRIORITY_COLORS.LOW;
    const status = String(task.status || "OPEN").toUpperCase();

    return (
      <View
        key={String(task.task_id || `${task.title}-${task.created_at}`)}
        style={[styles.taskCard, { borderLeftColor: priorityColor }]}
      >
        <View style={styles.taskTop}>
          <Text style={styles.taskTitle}>{toPharmaCopy(String(task.title || "Task"))}</Text>
          <View style={[styles.priorityPill, { backgroundColor: priorityColor }]}>
            <Text style={styles.priorityPillText}>{priority}</Text>
          </View>
        </View>
        <Text style={styles.taskDesc}>
          {toPharmaCopy(String(task.description || "No description provided."))}
        </Text>
        <View style={styles.taskMetaRow}>
          <Text style={styles.taskMeta}>Asset: {task.asset_id || "—"}</Text>
          <Text style={styles.taskMeta}>SLA: {task.sla_hours ?? "—"}h</Text>
          <Text style={[styles.taskMeta, { color: statusTone(status), fontWeight: "700" }]}>
            {status}
          </Text>
          <Text style={styles.taskMeta}>{taskTimeLabel(task.created_at)}</Text>
        </View>
      </View>
    );
  };

  return (
    <LinearGradient colors={["#0369a1", "#e0f2fe"]} style={{ flex: 1 }}>
      <ScrollView
        contentContainerStyle={styles.container}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
        showsVerticalScrollIndicator={false}
      >
        <Text style={styles.title}>Operations History</Text>
        <Text style={styles.subtitle}>
          {storageSummary}
          {lastFetchedAt ? ` · synced ${new Date(lastFetchedAt).toLocaleTimeString()}` : ""}
        </Text>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Current Snapshot</Text>
          {tankRows.length === 0 ? (
            <Text style={styles.emptyText}>No live tank rows yet.</Text>
          ) : (
            tankRows.map((t) => (
              <View key={t.tank_id} style={styles.snapshotRow}>
                <Text style={styles.snapshotName}>
                  {t.tank_id} ({t.type || "Storage"})
                </Text>
                <Text style={styles.snapshotValue}>
                  {t.level_percentage.toFixed(1)}% · {t.level_state}
                </Text>
              </View>
            ))
          )}

          <View style={styles.divider} />

          {pumpRows.length === 0 ? (
            <Text style={styles.emptyText}>No live equipment rows yet.</Text>
          ) : (
            pumpRows.map((p: any) => {
              const pid = String(p.pump_id || "");
              const maint = maintenanceRows.find((m: any) => String(m.pump_id) === pid);
              return (
                <View key={pid} style={styles.snapshotRow}>
                  <Text style={styles.snapshotName}>{formatPumpTankLabel(snapshot, pid, maint?.tank_id)}</Text>
                  <Text style={styles.snapshotValue}>{formatPumpRowSummary(p, maint)}</Text>
                </View>
              );
            })
          )}
        </View>

        <View style={styles.sectionWrap}>
          <Text style={styles.sectionTitle}>Current Run Tasks ({currentRunTasks.length})</Text>
          {currentRunTasks.length === 0 ? (
            <Text style={styles.sectionEmpty}>No tasks generated in this run.</Text>
          ) : (
            currentRunTasks.map(renderTaskCard)
          )}
        </View>

        <View style={styles.sectionWrap}>
          <Text style={styles.sectionTitle}>
            Task History ({tasksLoading ? "..." : historicalTasks.length})
          </Text>
          {tasksLoading ? (
            <Text style={styles.sectionEmpty}>Loading task history...</Text>
          ) : historicalTasks.length === 0 ? (
            <Text style={styles.sectionEmpty}>No additional persisted tasks.</Text>
          ) : (
            historicalTasks.map(renderTaskCard)
          )}
        </View>
      </ScrollView>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  loadingWrap: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  loadingText: {
    marginTop: 12,
    fontSize: 15,
    color: "#ffffff",
    fontWeight: "600",
  },
  container: {
    paddingHorizontal: 14,
    paddingTop: 16,
    paddingBottom: 24,
  },
  title: {
    fontSize: 26,
    fontWeight: "800",
    color: "#ffffff",
    textAlign: "center",
  },
  subtitle: {
    marginTop: 6,
    marginBottom: 14,
    fontSize: 12,
    color: "rgba(255,255,255,0.9)",
    textAlign: "center",
  },
  card: {
    backgroundColor: "rgba(255,255,255,0.96)",
    borderRadius: 14,
    padding: 14,
    marginBottom: 14,
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: "#0f172a",
    marginBottom: 8,
  },
  snapshotRow: {
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: "#e2e8f0",
  },
  snapshotName: {
    fontSize: 13,
    color: "#0f172a",
    fontWeight: "600",
  },
  snapshotValue: {
    marginTop: 3,
    fontSize: 12,
    color: "#475569",
  },
  divider: {
    height: 1,
    backgroundColor: "#cbd5e1",
    marginVertical: 10,
  },
  emptyText: {
    fontSize: 12,
    color: "#64748b",
  },
  sectionWrap: {
    marginBottom: 12,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: "#ffffff",
    marginBottom: 8,
  },
  sectionEmpty: {
    fontSize: 12,
    color: "rgba(255,255,255,0.9)",
    marginBottom: 10,
  },
  taskCard: {
    backgroundColor: "#ffffff",
    borderRadius: 12,
    padding: 12,
    borderLeftWidth: 4,
    marginBottom: 10,
  },
  taskTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
  },
  taskTitle: {
    flex: 1,
    fontSize: 14,
    fontWeight: "700",
    color: "#0f172a",
  },
  priorityPill: {
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  priorityPillText: {
    fontSize: 10,
    color: "#ffffff",
    fontWeight: "800",
  },
  taskDesc: {
    marginTop: 7,
    fontSize: 12,
    color: "#475569",
    lineHeight: 17,
  },
  taskMetaRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
    marginTop: 9,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: "#e2e8f0",
  },
  taskMeta: {
    fontSize: 11,
    color: "#64748b",
  },
});
