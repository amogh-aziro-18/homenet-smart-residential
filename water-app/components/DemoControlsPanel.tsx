import React from "react";
import { View, Text, Switch, StyleSheet } from "react-native";

type Props = {
  workflowEnabled: boolean;
  alertsEnabled: boolean;
  onWorkflowToggle: (value: boolean) => void;
  onAlertsToggle: (value: boolean) => void;
  disabled?: boolean;
};

export default function DemoControlsPanel({
  workflowEnabled,
  alertsEnabled,
  onWorkflowToggle,
  onAlertsToggle,
  disabled,
}: Props) {
  return (
    <View style={styles.wrap}>
      <Text style={styles.panelTitle}>Demo controls</Text>

      <View style={styles.row}>
        <View style={styles.textBlock}>
          <Text style={styles.label}>Workflow demo</Text>
          <Text style={styles.hint}>
            Task assignment flow — storage, equipment, technician, then Operations
          </Text>
        </View>
        <Switch
          value={workflowEnabled}
          onValueChange={onWorkflowToggle}
          disabled={disabled}
          trackColor={{ false: "rgba(255,255,255,0.35)", true: "#38bdf8" }}
          thumbColor={workflowEnabled ? "#ffffff" : "#f1f5f9"}
        />
      </View>

      <View style={styles.divider} />

      <View style={styles.row}>
        <View style={styles.textBlock}>
          <Text style={styles.label}>Alert notifications</Text>
          <Text style={styles.hint}>
            Low storage and equipment risk popups aligned with live dashboard data
          </Text>
        </View>
        <Switch
          value={alertsEnabled}
          onValueChange={onAlertsToggle}
          disabled={disabled}
          trackColor={{ false: "rgba(255,255,255,0.35)", true: "#fbbf24" }}
          thumbColor={alertsEnabled ? "#ffffff" : "#f1f5f9"}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    width: "92%",
    marginBottom: 12,
    padding: 12,
    borderRadius: 10,
    backgroundColor: "rgba(255,255,255,0.12)",
  },
  panelTitle: {
    fontSize: 10,
    fontWeight: "700",
    color: "rgba(255,255,255,0.8)",
    textTransform: "uppercase",
    letterSpacing: 0.6,
    marginBottom: 10,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  divider: {
    height: 1,
    backgroundColor: "rgba(255,255,255,0.2)",
    marginVertical: 10,
  },
  textBlock: {
    flex: 1,
  },
  label: {
    fontSize: 13,
    fontWeight: "800",
    color: "#ffffff",
    marginBottom: 2,
  },
  hint: {
    fontSize: 11,
    color: "rgba(255,255,255,0.82)",
    lineHeight: 15,
  },
});
