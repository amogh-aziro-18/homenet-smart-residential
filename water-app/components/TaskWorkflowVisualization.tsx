import React, { useEffect, useMemo, useState } from "react";
import { View, Text, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";

const STAGES = [
  { key: "open", label: "Open", icon: "document-text-outline" as const },
  { key: "dispatch", label: "Dispatch initiated", icon: "car-outline" as const },
  { key: "progress", label: "In progress", icon: "hammer-outline" as const },
  { key: "done", label: "Completed", icon: "checkmark-circle-outline" as const },
];

type Props = {
  task: {
    task_id?: string;
    title?: string;
    status?: string;
    created_at?: string;
    asset_id?: string;
    priority?: string;
  };
};

function stageIndexFromAge(ageMs: number): number {
  if (ageMs < 8000) return 0;
  if (ageMs < 16000) return 1;
  if (ageMs < 24000) return 2;
  return 3;
}

export default function TaskWorkflowVisualization({ task }: Props) {
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 2000);
    return () => clearInterval(id);
  }, []);

  const activeIdx = useMemo(() => {
    const created = task.created_at ? new Date(task.created_at).getTime() : Date.now();
    const age = Date.now() - (Number.isNaN(created) ? Date.now() : created);
    return stageIndexFromAge(age);
  }, [task.created_at, tick]);

  const backendStatus = String(task.status || "OPEN").toUpperCase();

  return (
    <View style={styles.wrap}>
      <Text style={styles.vizLabel}>Workflow visualization (demo)</Text>
      <Text style={styles.backendNote}>
        Backend status: {backendStatus}
        {task.asset_id ? ` · ${task.asset_id}` : ""}
      </Text>
      {STAGES.map((stage, idx) => {
        const done = idx < activeIdx;
        const active = idx === activeIdx;
        const color = done ? "#22c55e" : active ? "#0369a1" : "#cbd5e1";
        return (
          <View key={stage.key} style={styles.row}>
            <Ionicons name={stage.icon} size={18} color={color} />
            <Text
              style={[
                styles.stageText,
                active && styles.stageActive,
                done && styles.stageDone,
              ]}
            >
              {stage.label}
            </Text>
            {active ? <View style={styles.activeDot} /> : null}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: "#e2e8f0",
  },
  vizLabel: {
    fontSize: 10,
    fontWeight: "700",
    color: "#64748b",
    textTransform: "uppercase",
    letterSpacing: 0.6,
    marginBottom: 6,
  },
  backendNote: {
    fontSize: 11,
    color: "#94a3b8",
    marginBottom: 8,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 4,
  },
  stageText: {
    fontSize: 12,
    color: "#94a3b8",
    flex: 1,
  },
  stageActive: {
    color: "#0369a1",
    fontWeight: "700",
  },
  stageDone: {
    color: "#16a34a",
    fontWeight: "600",
  },
  activeDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: "#0369a1",
  },
});
