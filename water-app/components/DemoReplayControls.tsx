import React from "react";
import { View, Text, TouchableOpacity, StyleSheet } from "react-native";

type Props = {
  onTestAlert: () => void;
  onTestWorkflow: () => void;
  disabled?: boolean;
};

export default function DemoReplayControls({
  onTestAlert,
  onTestWorkflow,
  disabled,
}: Props) {
  return (
    <View style={styles.wrap}>
      <Text style={styles.label}>Demo controls</Text>
      <View style={styles.row}>
        <TouchableOpacity
          style={[styles.btn, disabled && styles.btnDisabled]}
          onPress={onTestAlert}
          disabled={disabled}
        >
          <Text style={styles.btnText}>Test Latest Alert</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.btn, styles.btnAlt, disabled && styles.btnDisabled]}
          onPress={onTestWorkflow}
          disabled={disabled}
        >
          <Text style={styles.btnText}>Test Latest Workflow</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    width: "92%",
    marginBottom: 12,
    padding: 10,
    borderRadius: 10,
    backgroundColor: "rgba(255,255,255,0.12)",
  },
  label: {
    fontSize: 10,
    fontWeight: "700",
    color: "rgba(255,255,255,0.8)",
    textTransform: "uppercase",
    letterSpacing: 0.6,
    marginBottom: 8,
  },
  row: {
    flexDirection: "row",
    gap: 8,
    flexWrap: "wrap",
  },
  btn: {
    backgroundColor: "rgba(255,255,255,0.92)",
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
  },
  btnAlt: {
    backgroundColor: "rgba(255,255,255,0.75)",
  },
  btnDisabled: {
    opacity: 0.5,
  },
  btnText: {
    fontSize: 12,
    fontWeight: "700",
    color: "#0369a1",
  },
});
