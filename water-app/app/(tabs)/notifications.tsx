import React, { useMemo } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
} from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";
import {
  buildOperationalTimeline,
  TimelineEvent,
  tankStatePriority,
  pumpRiskPriority,
} from "../../services/api";
import { useSupervisorData } from "../context/SupervisorDataContext";
function severityColor(severity?: string): string {
  const s = String(severity || "").toUpperCase();
  if (s === "CRITICAL") return "#ef4444";
  if (s === "HIGH" || s === "WARNING") return "#f59e0b";
  if (s === "MEDIUM") return "#eab308";
  return "#22c55e";
}

function formatTime(ts: string): string {
  const dt = new Date(ts);
  if (Number.isNaN(dt.getTime())) return "—";
  return dt.toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function eventIcon(event: TimelineEvent): keyof typeof Ionicons.glyphMap {
  const name = event.icon as keyof typeof Ionicons.glyphMap;
  return name || "ellipse-outline";
}

export default function Notifications() {
  const { data: supervisorData, loading: supervisorLoading } = useSupervisorData();

  const timeline = useMemo(
    () => (supervisorData ? buildOperationalTimeline(supervisorData) : []),
    [supervisorData]
  );

  const tankStates = useMemo(() => {
    return [...(supervisorData?.multi_tank_insights || [])].sort(
      (a, b) => tankStatePriority(a.level_state) - tankStatePriority(b.level_state)
    );
  }, [supervisorData]);

  const pumpRisks = useMemo(() => {
    return [...(supervisorData?.multi_maintenance || [])].sort(
      (a, b) => pumpRiskPriority(a.risk_level) - pumpRiskPriority(b.risk_level)
    );
  }, [supervisorData]);

  const loading = supervisorLoading && !supervisorData;

  if (loading) {
    return (
      <LinearGradient colors={["#0369a1", "#e0f2fe"]} style={{ flex: 1 }}>
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#fff" />
          <Text style={styles.loadingText}>Loading operational timeline…</Text>
        </View>
      </LinearGradient>
    );
  }

  return (
    <LinearGradient colors={["#0369a1", "#e0f2fe"]} style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={styles.pageTitle}>Operations Timeline</Text>
        <Text style={styles.pageSubtitle}>
          Alerts and tasks from supervisor snapshot
        </Text>

        <View style={styles.statusRow}>
          <Text style={styles.statusChip}>
            Storage:{" "}
            {tankStates.map((t) => `${t.tank_id} ${t.level_state}`).join(" · ") || "—"}
          </Text>
          <Text style={styles.statusChip}>
            Equipment:{" "}
            {pumpRisks.map((p) => `${p.pump_id} ${p.risk_level}`).join(" · ") || "—"}
          </Text>
        </View>

        {timeline.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>No alerts or tasks in this run</Text>
            <Text style={styles.emptyBody}>
              Timeline is built from backend alerts and tasks only. New events appear when the
              supervisor generates them.
            </Text>
          </View>
        ) : (
          timeline.map((event, idx) => (
            <View key={event.id} style={styles.timelineRow}>
              <View style={styles.timelineRail}>
                <View
                  style={[
                    styles.timelineDot,
                    { backgroundColor: severityColor(event.severity) },
                  ]}
                />
                {idx < timeline.length - 1 ? <View style={styles.timelineLine} /> : null}
              </View>
              <View
                style={[
                  styles.eventCard,
                  { borderLeftColor: severityColor(event.severity) },
                  event.synthesized && styles.eventCardSynth,
                ]}
              >
                <View style={styles.eventHeader}>
                  <Ionicons
                    name={eventIcon(event)}
                    size={20}
                    color={severityColor(event.severity)}
                  />
                  <Text style={styles.eventTitle}>{event.title}</Text>
                </View>
                <Text style={styles.eventMessage}>{event.message}</Text>
                <View style={styles.eventMeta}>
                  {event.assetId ? (
                    <Text style={styles.metaText}>
                      {event.assetType || "ASSET"} · {event.assetId}
                    </Text>
                  ) : null}
                  <Text style={styles.metaTime}>{formatTime(event.timestamp)}</Text>
                </View>
                {event.synthesized ? (
                  <Text style={styles.synthNote}>Workflow visualization (demo)</Text>
                ) : null}
              </View>
            </View>
          ))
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
  pageSubtitle: {
    fontSize: 14,
    color: "rgba(255,255,255,0.9)",
    marginBottom: 4,
  },
  statusRow: { marginBottom: 14, gap: 6 },
  statusChip: {
    fontSize: 11,
    color: "rgba(255,255,255,0.85)",
    fontWeight: "600",
  },
  emptyCard: {
    backgroundColor: "rgba(255,255,255,0.95)",
    borderRadius: 12,
    padding: 20,
  },
  emptyTitle: { fontSize: 16, fontWeight: "700", color: "#0f172a" },
  emptyBody: { fontSize: 13, color: "#64748b", marginTop: 8, lineHeight: 20 },
  timelineRow: { flexDirection: "row", marginBottom: 4 },
  timelineRail: { width: 24, alignItems: "center" },
  timelineDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    marginTop: 18,
  },
  timelineLine: {
    flex: 1,
    width: 2,
    backgroundColor: "rgba(255,255,255,0.35)",
    marginTop: 4,
    minHeight: 40,
  },
  eventCard: {
    flex: 1,
    backgroundColor: "rgba(255,255,255,0.95)",
    borderRadius: 12,
    padding: 14,
    marginBottom: 10,
    marginLeft: 8,
    borderLeftWidth: 4,
  },
  eventCardSynth: {
    backgroundColor: "rgba(255,255,255,0.88)",
  },
  eventHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 6,
  },
  eventTitle: { fontSize: 15, fontWeight: "700", color: "#0f172a", flex: 1 },
  eventMessage: { fontSize: 13, color: "#475569", lineHeight: 19 },
  eventMeta: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 8,
    flexWrap: "wrap",
    gap: 4,
  },
  metaText: { fontSize: 11, color: "#64748b", fontWeight: "600" },
  metaTime: { fontSize: 11, color: "#94a3b8" },
  synthNote: {
    fontSize: 10,
    color: "#94a3b8",
    fontStyle: "italic",
    marginTop: 6,
    fontWeight: "600",
  },
});
