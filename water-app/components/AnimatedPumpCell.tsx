import React, { useEffect, useRef } from "react";
import { View, Text, StyleSheet, Animated, Easing } from "react-native";
import { Ionicons } from "@expo/vector-icons";

type Props = {
  pumpId: string;
  tankId?: string;
  riskLevel: string;
  status?: string;
  healthScore?: number | null;
  vibration?: number | null;
  temperature?: number | null;
  compact?: boolean;
};

function rotationMs(risk: string): number {
  if (risk === "CRITICAL") return 900;
  if (risk === "HIGH") return 1400;
  if (risk === "MEDIUM") return 2200;
  return 3200;
}

export default function AnimatedPumpCell({
  pumpId,
  tankId,
  riskLevel,
  status,
  healthScore,
  vibration,
  temperature,
  compact = false,
}: Props) {
  const risk = String(riskLevel || "LOW").toUpperCase();
  const spin = useRef(new Animated.Value(0)).current;
  const pulse = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    spin.setValue(0);
    const loop = Animated.loop(
      Animated.timing(spin, {
        toValue: 1,
        duration: rotationMs(risk),
        easing: Easing.linear,
        useNativeDriver: true,
      })
    );
    loop.start();
    return () => loop.stop();
  }, [risk, spin]);

  useEffect(() => {
    if (risk !== "HIGH" && risk !== "CRITICAL") {
      pulse.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1.08,
          duration: 500,
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 1,
          duration: 500,
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [risk, pulse]);

  const rotate = spin.interpolate({
    inputRange: [0, 1],
    outputRange: ["0deg", "360deg"],
  });

  const riskColor =
    risk === "CRITICAL"
      ? "#ef4444"
      : risk === "HIGH"
      ? "#f59e0b"
      : risk === "MEDIUM"
      ? "#eab308"
      : "#22c55e";

  const label = String(pumpId || "").toUpperCase().startsWith("C")
    ? "Compressor"
    : "Pump";

  return (
    <View style={[styles.wrap, compact && styles.wrapCompact]}>
      <Animated.View
        style={[
          styles.iconRing,
          { borderColor: riskColor, transform: [{ scale: pulse }] },
        ]}
      >
        <Animated.View style={{ transform: [{ rotate }] }}>
          <Ionicons name="cog" size={compact ? 22 : 28} color={riskColor} />
        </Animated.View>
      </Animated.View>
      <View style={styles.meta}>
        <Text style={[styles.title, compact && styles.titleCompact]}>
          {label} {pumpId}
        </Text>
        {!compact ? (
          <Text style={styles.sub}>
            → Tank {tankId || "—"} · {String(status || "—")} · Risk {risk}
          </Text>
        ) : null}
        {!compact && (vibration != null || temperature != null) ? (
          <Text style={styles.telemetry}>
            {vibration != null ? `Vib ${Number(vibration).toFixed(1)} mm/s` : ""}
            {vibration != null && temperature != null ? " · " : ""}
            {temperature != null ? `Temp ${Number(temperature).toFixed(1)}°C` : ""}
            {healthScore != null
              ? ` · Health ${(Number(healthScore) * 100).toFixed(0)}%`
              : ""}
          </Text>
        ) : null}
      </View>
      <View style={[styles.badge, { backgroundColor: riskColor }]}>
        <Text style={styles.badgeText}>{risk}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(255,255,255,0.95)",
    borderRadius: 12,
    padding: 12,
    marginBottom: 8,
    gap: 10,
  },
  wrapCompact: {
    padding: 8,
    marginBottom: 6,
  },
  iconRing: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#f8fafc",
  },
  meta: { flex: 1 },
  title: { fontSize: 15, fontWeight: "700", color: "#0f172a" },
  titleCompact: { fontSize: 13 },
  sub: { fontSize: 12, color: "#475569", marginTop: 2 },
  telemetry: { fontSize: 11, color: "#64748b", marginTop: 4 },
  badge: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  badgeText: { color: "#fff", fontSize: 10, fontWeight: "800" },
});
