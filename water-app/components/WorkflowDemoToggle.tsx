import React from "react";
import { View, Text, Switch, StyleSheet } from "react-native";

type Props = {
  enabled: boolean;
  onToggle: (value: boolean) => void;
  disabled?: boolean;
};

export default function WorkflowDemoToggle({
  enabled,
  onToggle,
  disabled,
}: Props) {
  return (
    <View style={styles.wrap}>
      <View style={styles.textBlock}>
        <Text style={styles.label}>Workflow demo</Text>
        <Text style={styles.hint}>
          Turn on to preview the operational response — then open Operations below
        </Text>
      </View>
      <Switch
        value={enabled}
        onValueChange={onToggle}
        disabled={disabled}
        trackColor={{ false: "rgba(255,255,255,0.35)", true: "#38bdf8" }}
        thumbColor={enabled ? "#ffffff" : "#f1f5f9"}
      />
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
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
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
