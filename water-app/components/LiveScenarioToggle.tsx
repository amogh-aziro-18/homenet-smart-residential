import React from "react";
import { View, Text, TouchableOpacity, StyleSheet } from "react-native";
import { useMode } from "../app/context/ModeContext";

export default function LiveScenarioToggle({ compact = false }: { compact?: boolean }) {
  const { viewMode, setViewMode } = useMode();

  return (
    <View style={[styles.wrap, compact && styles.wrapCompact]}>
      <TouchableOpacity
        style={[styles.segment, viewMode === "live" && styles.segmentOn]}
        onPress={() => setViewMode("live")}
      >
        <Text style={[styles.segmentText, viewMode === "live" && styles.segmentTextOn]}>
          Live
        </Text>
      </TouchableOpacity>
      <TouchableOpacity
        style={[styles.segment, viewMode === "scenario" && styles.segmentOn]}
        onPress={() => setViewMode("scenario")}
      >
        <Text
          style={[styles.segmentText, viewMode === "scenario" && styles.segmentTextOn]}
        >
          Scenario
        </Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: "row",
    alignSelf: "flex-start",
    backgroundColor: "rgba(255,255,255,0.2)",
    borderRadius: 10,
    padding: 3,
    marginBottom: 10,
  },
  wrapCompact: {
    marginBottom: 6,
  },
  segment: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 8,
  },
  segmentOn: {
    backgroundColor: "#fff",
  },
  segmentText: {
    fontSize: 13,
    fontWeight: "600",
    color: "rgba(255,255,255,0.85)",
  },
  segmentTextOn: {
    color: "#0369a1",
    fontWeight: "800",
  },
});
