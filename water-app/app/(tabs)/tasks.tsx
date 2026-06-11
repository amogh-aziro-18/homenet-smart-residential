import React, { useMemo } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  RefreshControl,
} from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";
import { useSupervisorData } from "../context/SupervisorDataContext";
import {
  FIXED_EQUIPMENT_IDS,
  FIXED_TANK_IDS,
  formatEquipmentAssetName,
  formatPumpTankLabel,
  getTechnicianForPump,
  tankTypeLabel,
} from "../../services/api";
import TaskWorkflowVisualization from "../../components/TaskWorkflowVisualization";

function assetSortKey(assetId?: string): number {
  const id = String(assetId || "");
  const tankIdx = FIXED_TANK_IDS.indexOf(id as (typeof FIXED_TANK_IDS)[number]);
  if (tankIdx >= 0) return tankIdx;
  const pumpIdx = FIXED_EQUIPMENT_IDS.indexOf(
    id as (typeof FIXED_EQUIPMENT_IDS)[number]
  );
  if (pumpIdx >= 0) return 10 + pumpIdx;
  return 99;
}

function taskLiveContext(data: any, task: any): string | null {
  const assetId = String(task?.asset_id || "");
  if (!assetId) return null;

  const tank = (data?.multi_tank_insights || []).find(
    (t: any) => String(t.tank_id) === assetId
  );
  if (tank) {
    const pct = Number(tank.level_percentage ?? 0).toFixed(0);
    const state = String(tank.level_state || "NORMAL").toUpperCase();
    return `${tankTypeLabel(tank.type)} ${assetId} at ${pct}% (${state})`;
  }

  const maint = (data?.multi_maintenance || []).find(
    (m: any) => String(m.pump_id) === assetId
  );
  if (maint) {
    const risk = String(maint.risk_level || "LOW").toUpperCase();
    const tankId = maint.tank_id ? String(maint.tank_id) : "—";
    return `${formatEquipmentAssetName(assetId)} on ${tankId} — ${risk} maintenance risk`;
  }

  return null;
}

export default function TasksScreen() {
  const { data, loading, refresh, lastFetchedAt } = useSupervisorData();
  const [refreshing, setRefreshing] = React.useState(false);

  const allTasks = useMemo(() => {
    const created = data?.created_tasks ?? data?.tasks ?? [];
    const list = Array.isArray(created) ? created : [];
    const seen = new Set<string>();
    const merged: any[] = [];
    for (const t of list) {
      const id = String(t?.task_id || t?.title || "");
      if (!id || seen.has(id)) continue;
      seen.add(id);
      merged.push(t);
    }
    return merged.sort((a, b) => {
      const order: Record<string, number> = {
        CRITICAL: 0,
        HIGH: 1,
        MEDIUM: 2,
        LOW: 3,
      };
      const pa = order[String(a.priority).toUpperCase()] ?? 9;
      const pb = order[String(b.priority).toUpperCase()] ?? 9;
      if (pa !== pb) return pa - pb;
      return assetSortKey(a.asset_id) - assetSortKey(b.asset_id);
    });
  }, [data, lastFetchedAt]);

  const assignmentLines = useMemo(() => {
    const lines: string[] = [];
    const seen = new Set<string>();
    for (const a of data?.technician_assignments || []) {
      const name = String(a?.technician_name || "").trim();
      const asset = String(a?.pump_id || "").trim();
      if (!name) continue;
      const key = `${name}|${asset}`;
      if (seen.has(key)) continue;
      seen.add(key);
      lines.push(
        asset ? `${name} → ${formatEquipmentAssetName(asset)}` : name
      );
    }
    const site = data?.technician_assignment;
    if (site?.technician_name) {
      const asset = String(site.asset_id || "").trim();
      const key = `${site.technician_name}|${asset}`;
      if (!seen.has(key)) {
        lines.push(
          asset
            ? `${site.technician_name} → ${formatEquipmentAssetName(asset)}`
            : String(site.technician_name)
        );
      }
    }
    return lines;
  }, [data]);

  const onRefresh = async () => {
    setRefreshing(true);
    await refresh();
    setRefreshing(false);
  };

  if (loading && !data) {
    return (
      <LinearGradient colors={["#0369a1", "#e0f2fe"]} style={{ flex: 1 }}>
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#fff" />
          <Text style={styles.loadingText}>Loading operations tasks…</Text>
        </View>
      </LinearGradient>
    );
  }

  return (
    <LinearGradient colors={["#0369a1", "#e0f2fe"]} style={{ flex: 1 }}>
      <ScrollView
        contentContainerStyle={styles.container}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
        }
      >
        <Text style={styles.pageTitle}>Operations Tasks</Text>
        <Text style={styles.pageSubtitle}>
          Supervisor-generated work orders · BLD_001
        </Text>

        {assignmentLines.length > 0 ? (
          <View style={styles.techCard}>
            <Ionicons name="people-outline" size={22} color="#0369a1" />
            <View style={styles.techBody}>
              <Text style={styles.techTitle}>Technician assignments</Text>
              {assignmentLines.map((line, i) => (
                <Text key={`assign-${i}`} style={styles.techLine}>
                  • {line}
                </Text>
              ))}
            </View>
          </View>
        ) : null}

        <Text style={styles.sectionLabel}>Open tasks ({allTasks.length})</Text>

        {allTasks.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyText}>No open tasks in this run.</Text>
            <Text style={styles.emptySub}>
              Tasks appear when storage is LOW/CRITICAL or equipment risk is elevated.
            </Text>
          </View>
        ) : (
          allTasks.map((item, index) => {
            const pri = String(item.priority || "MEDIUM").toUpperCase();
            const color =
              pri === "CRITICAL"
                ? "#ef4444"
                : pri === "HIGH"
                ? "#f59e0b"
                : "#0369a1";
            const assetId = item.asset_id ? String(item.asset_id) : "";
            const tech =
              (assetId && data ? getTechnicianForPump(data, assetId) : null) ||
              data?.technician_assignment?.technician_name;
            const liveCtx = data ? taskLiveContext(data, item) : null;

            return (
              <View key={item.task_id || `task-${index}`} style={styles.taskCard}>
                <View style={[styles.priorityPill, { backgroundColor: color }]}>
                  <Text style={styles.priorityText}>{pri}</Text>
                </View>
                <Text style={styles.taskTitle}>{item.title || "Task"}</Text>
                {item.description ? (
                  <Text style={styles.taskDesc} numberOfLines={4}>
                    {item.description}
                  </Text>
                ) : null}
                {liveCtx ? (
                  <Text style={styles.liveCtx}>Live: {liveCtx}</Text>
                ) : null}
                {assetId ? (
                  <Text style={styles.taskMeta}>
                    Asset: {formatPumpTankLabel(data, assetId, item.asset_id)}
                  </Text>
                ) : null}
                {tech ? (
                  <Text style={[styles.taskMeta, styles.techHighlight]}>
                    Assigned: {tech}
                  </Text>
                ) : null}
                {item.sla_hours != null ? (
                  <Text style={styles.taskMeta}>SLA: {item.sla_hours}h</Text>
                ) : null}
                <TaskWorkflowVisualization task={item} />
              </View>
            );
          })
        )}
      </ScrollView>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, paddingTop: 56, paddingBottom: 32 },
  center: { flex: 1, justifyContent: "center", alignItems: "center" },
  loadingText: { color: "#fff", marginTop: 12, fontSize: 16, fontWeight: "600" },
  pageTitle: { fontSize: 26, fontWeight: "800", color: "#fff" },
  pageSubtitle: { fontSize: 14, color: "rgba(255,255,255,0.9)", marginBottom: 4 },
  techCard: {
    flexDirection: "row",
    backgroundColor: "#fff",
    borderRadius: 12,
    padding: 14,
    marginBottom: 16,
    marginTop: 8,
    gap: 10,
    alignItems: "flex-start",
  },
  techBody: { flex: 1 },
  techTitle: {
    fontSize: 11,
    color: "#64748b",
    fontWeight: "600",
    textTransform: "uppercase",
    marginBottom: 6,
  },
  techLine: {
    fontSize: 14,
    fontWeight: "700",
    color: "#0f172a",
    marginBottom: 3,
    lineHeight: 19,
  },
  sectionLabel: {
    fontSize: 13,
    fontWeight: "700",
    color: "rgba(255,255,255,0.95)",
    marginBottom: 10,
    textTransform: "uppercase",
    letterSpacing: 1,
  },
  emptyCard: {
    backgroundColor: "rgba(255,255,255,0.95)",
    borderRadius: 12,
    padding: 20,
  },
  emptyText: { fontSize: 16, fontWeight: "600", color: "#334155" },
  emptySub: { fontSize: 13, color: "#64748b", marginTop: 8, lineHeight: 20 },
  taskCard: {
    backgroundColor: "#fff",
    borderRadius: 12,
    padding: 14,
    marginBottom: 10,
  },
  priorityPill: {
    alignSelf: "flex-start",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    marginBottom: 8,
  },
  priorityText: { color: "#fff", fontSize: 10, fontWeight: "800" },
  taskTitle: { fontSize: 16, fontWeight: "700", color: "#0f172a" },
  taskDesc: { fontSize: 13, color: "#475569", marginTop: 6, lineHeight: 19 },
  liveCtx: {
    fontSize: 13,
    color: "#0369a1",
    fontWeight: "600",
    marginTop: 8,
    lineHeight: 18,
  },
  taskMeta: { fontSize: 12, color: "#64748b", marginTop: 4 },
  techHighlight: {
    color: "#15803d",
    fontWeight: "700",
  },
});
