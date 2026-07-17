import React, { useMemo } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  TouchableOpacity,
} from "react-native";
import { useRouter } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";
import {
  buildExecutiveSiteSummary,
  formatEquipmentAssetName,
  formatExecutiveForecastLine,
  formatExecutiveRiskLabel,
  formatExecutiveTankLevel,
  getFixedOrderMaintenance,
  getFixedOrderTankInsights,
  getLinkedMaintenanceForTank,
  getPumpInsight,
  getPrimaryTank,
  tankTypeLabel,
  toExecutiveText,
  buildWorkforceSnapshot,
} from "../../services/api";
import { useSupervisorData } from "../context/SupervisorDataContext";
import AnimatedTankCell from "../../components/AnimatedTankCell";
import AnimatedPumpCell from "../../components/AnimatedPumpCell";

function statusToneColor(tone: "good" | "warn" | "critical"): string {
  if (tone === "critical") return "#ef4444";
  if (tone === "warn") return "#f59e0b";
  return "#22c55e";
}

function tankAccentColor(levelState: string): string {
  const s = String(levelState || "").toUpperCase();
  if (s === "CRITICAL") return "#ef4444";
  if (s === "LOW") return "#f59e0b";
  return "#22c55e";
}

function riskColor(risk: string): string {
  const r = String(risk || "LOW").toUpperCase();
  if (r === "CRITICAL") return "#ef4444";
  if (r === "HIGH") return "#f59e0b";
  if (r === "MEDIUM") return "#eab308";
  return "#22c55e";
}

export default function Details() {
  const router = useRouter();
  const { data: waterData, loading } = useSupervisorData();

  const fixedTanks = useMemo(
    () => (waterData ? getFixedOrderTankInsights(waterData) : []),
    [waterData]
  );

  const primaryTankId = useMemo(
    () => (waterData ? getPrimaryTank(waterData)?.tank_id ?? null : null),
    [waterData]
  );

  const fixedEquipment = useMemo(
    () => (waterData ? getFixedOrderMaintenance(waterData) : []),
    [waterData]
  );

  const siteSummary = useMemo(
    () => (waterData ? buildExecutiveSiteSummary(waterData) : null),
    [waterData]
  );

  const workforce = useMemo(() => {
    if (!waterData) return { rows: [], availableCount: 0, assignedCount: 0 };
    return buildWorkforceSnapshot(waterData);
  }, [waterData]);

  if (loading && !waterData) {
    return (
      <LinearGradient colors={["#0ea5e9", "#e0f2fe"]} style={{ flex: 1 }}>
        <View style={styles.center}>
          <ActivityIndicator size="large" color="white" />
          <Text style={styles.loadingText}>Loading site intelligence…</Text>
        </View>
      </LinearGradient>
    );
  }

  const toneColor = siteSummary
    ? statusToneColor(siteSummary.statusTone)
    : "#22c55e";

  return (
    <LinearGradient colors={["#0ea5e9", "#e0f2fe"]} style={{ flex: 1 }}>
      <ScrollView
        contentContainerStyle={styles.container}
        showsVerticalScrollIndicator={false}
      >
        <Text style={styles.pageTitle}>Site Intelligence</Text>
        <Text style={styles.modeHint}>BLD_001 · Site intelligence</Text>

        <TouchableOpacity
          style={styles.backHubLink}
          onPress={() => router.push("/(tabs)")}
        >
          <Text style={styles.backHubLinkText}>← Operations hub</Text>
        </TouchableOpacity>

        {siteSummary ? (
          <View style={styles.siteStatusCard}>
            <View style={styles.siteStatusHeader}>
              <Ionicons
                name={
                  siteSummary.statusTone === "good"
                    ? "checkmark-circle"
                    : siteSummary.statusTone === "critical"
                    ? "alert-circle"
                    : "warning"
                }
                size={22}
                color={toneColor}
              />
              <Text style={[styles.siteStatusTitle, { color: toneColor }]}>
                Site Status: {siteSummary.statusLabel}
              </Text>
            </View>
            {siteSummary.bullets.map((line, idx) => (
              <Text key={`bullet-${idx}`} style={styles.siteStatusBullet}>
                • {line}
              </Text>
            ))}
          </View>
        ) : null}

        {fixedTanks.length > 0 ? (
          <View style={styles.sectionCard}>
            <Text style={styles.sectionTitle}>Storage</Text>
            <Text style={styles.sectionSubtitle}>
              T001 → T004 · inline level and forecast
            </Text>

            {fixedTanks.map((tank: any, idx: number) => {
              const tid = String(tank.tank_id || "");
              const forecast = (waterData?.multi_forecasts || []).find(
                (f: any) => String(f.tank_id) === tid
              );
              const linked = waterData
                ? getLinkedMaintenanceForTank(waterData, tid)
                : null;
              const linkedId = linked?.pump_id
                ? String(linked.pump_id)
                : "Not linked";
              const accent = tankAccentColor(tank.level_state);
              const isPrimary = tid === primaryTankId;

              return (
                <View
                  key={tid}
                  style={[styles.tankInlineRow, { borderLeftColor: accent }]}
                >
                  <View style={styles.tankAnimSlot}>
                    <AnimatedTankCell
                      tank={tank}
                      variant="mini"
                      tankIndex={idx}
                      isPrimary={isPrimary}
                      readonly
                    />
                  </View>
                  <View style={styles.tankInlineText}>
                    <Text style={styles.tankDetailTitle}>
                      {tid} · {tankTypeLabel(tank.type)}
                      {isPrimary ? " · Primary" : ""}
                    </Text>

                    <View style={styles.detailLine}>
                      <Text style={styles.detailLabel}>Level</Text>
                      <Text style={[styles.detailValue, { color: accent }]}>
                        {formatExecutiveTankLevel(tank)}
                      </Text>
                    </View>

                    <View style={styles.detailLine}>
                      <Text style={styles.detailLabel}>Forecast</Text>
                      <Text style={styles.detailValue}>
                        {formatExecutiveForecastLine(forecast, tank.type)}
                      </Text>
                    </View>

                    <View style={styles.detailLine}>
                      <Text style={styles.detailLabel}>Recommendation</Text>
                      <Text style={styles.detailValue}>
                        {forecast?.recommendation
                          ? toExecutiveText(String(forecast.recommendation))
                          : "Continue routine monitoring."}
                      </Text>
                    </View>

                    <View style={styles.detailLine}>
                      <Text style={styles.detailLabel}>Linked equipment</Text>
                      <Text style={styles.detailValue}>{linkedId}</Text>
                    </View>
                  </View>
                </View>
              );
            })}
          </View>
        ) : null}

        {fixedEquipment.length > 0 ? (
          <View style={styles.sectionCard}>
            <Text style={styles.sectionTitle}>Equipment</Text>
            <Text style={styles.sectionSubtitle}>
              P001 → P003 · C001
            </Text>

            {fixedEquipment.map((pm: any) => {
              const pumpId = String(pm.pump_id || "");
              const pump = waterData ? getPumpInsight(waterData, pumpId) : null;
              const tankId = pm.tank_id ? String(pm.tank_id) : "—";
              const risk = String(pm.risk_level || "LOW").toUpperCase();
              const accent = riskColor(risk);
              const vib = pm.vibration_mm_s ?? pump?.vibration_mm_s;
              const temp = pm.temperature_celsius ?? pump?.temperature_celsius;
              const signals: string[] = Array.isArray(pm.signals)
                ? pm.signals
                : [];

              return (
                <View
                  key={pumpId}
                  style={[styles.equipmentInlineRow, { borderLeftColor: accent }]}
                >
                  <View style={styles.pumpAnimSlot}>
                    <AnimatedPumpCell
                      pumpId={pumpId}
                      tankId={tankId !== "—" ? tankId : undefined}
                      riskLevel={risk}
                      status={pump?.status ? String(pump.status) : undefined}
                      healthScore={pm.health_score ?? pump?.health ?? null}
                      vibration={vib}
                      temperature={temp}
                      compact
                    />
                  </View>
                  <View style={styles.equipmentText}>
                    <View style={styles.equipmentHeader}>
                      <Text style={styles.equipmentTitle}>{pumpId}</Text>
                      <View
                        style={[styles.riskBadge, { backgroundColor: accent }]}
                      >
                        <Text style={styles.riskBadgeText}>{risk}</Text>
                      </View>
                    </View>

                    <Text style={styles.equipmentMeta}>
                      {formatEquipmentAssetName(pumpId)} · Serves storage {tankId}
                    </Text>
                    <Text style={styles.equipmentMeta}>
                      {formatExecutiveRiskLabel(risk)}
                    </Text>

                    <View style={styles.metricsRow}>
                      <Text style={styles.metricInline}>
                        Vib: {vib != null ? `${Number(vib).toFixed(1)} mm/s` : "—"}
                      </Text>
                      <Text style={styles.metricInline}>
                        Temp: {temp != null ? `${Number(temp).toFixed(1)} °C` : "—"}
                      </Text>
                    </View>

                    {signals.length > 0 ? (
                      <View style={styles.signalsBlock}>
                        <Text style={styles.signalsTitle}>Maintenance signals</Text>
                        {signals.slice(0, 3).map((sig, i) => (
                          <Text key={`${pumpId}-sig-${i}`} style={styles.signalLine}>
                            • {toExecutiveText(String(sig))}
                          </Text>
                        ))}
                      </View>
                    ) : (
                      <Text style={styles.equipmentMeta}>
                        Operating within expected range.
                      </Text>
                    )}
                  </View>
                </View>
              );
            })}
          </View>
        ) : null}

        {workforce.rows.length ? (
          <View style={styles.sectionCard}>
            <Text style={styles.sectionTitle}>Operations Workforce</Text>
            <Text style={styles.sectionSubtitle}>
              Available: {workforce.availableCount} · Assigned:{" "}
              {workforce.assignedCount}
            </Text>

            {workforce.rows.map((t) => (
              <View key={String(t.technician_name)} style={styles.workforceRow}>
                <Text style={styles.workforceName}>
                  {t.technician_name} · {t.status}
                </Text>

                <Text style={styles.workforceDetail}>
                  Current Assignment:{" "}
                  {t.currentAssignmentTitle ? t.currentAssignmentTitle : "—"}
                </Text>
                <Text style={styles.workforceDetail}>
                  Assigned Asset: {t.assignedAsset ? t.assignedAsset : "—"}
                </Text>
                <Text style={styles.workforceDetail}>
                  Task Priority: {t.taskPriority ? t.taskPriority : "—"}
                </Text>
              </View>
            ))}
          </View>
        ) : null}

        <View style={{ height: 30 }} />
      </ScrollView>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 15,
    paddingTop: 20,
    paddingBottom: 30,
  },
  center: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  loadingText: {
    color: "white",
    fontSize: 16,
    marginTop: 12,
    fontWeight: "600",
  },
  pageTitle: {
    fontSize: 28,
    fontWeight: "bold",
    color: "white",
    marginBottom: 6,
    textAlign: "center",
  },
  modeHint: {
    fontSize: 11,
    color: "rgba(255,255,255,0.85)",
    textAlign: "center",
    marginBottom: 8,
    letterSpacing: 1,
    textTransform: "uppercase",
  },
  backHubLink: {
    alignSelf: "center",
    marginBottom: 14,
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  backHubLinkText: {
    color: "#ffffff",
    fontSize: 13,
    fontWeight: "700",
    textDecorationLine: "underline",
  },
  siteStatusCard: {
    backgroundColor: "rgba(255,255,255,0.97)",
    borderRadius: 14,
    padding: 18,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: "rgba(15,23,42,0.06)",
  },
  siteStatusHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 12,
  },
  siteStatusTitle: {
    fontSize: 18,
    fontWeight: "800",
    flex: 1,
  },
  siteStatusBullet: {
    fontSize: 15,
    color: "#334155",
    lineHeight: 24,
    marginBottom: 4,
    fontWeight: "500",
  },
  sectionCard: {
    backgroundColor: "rgba(255,255,255,0.97)",
    borderRadius: 14,
    padding: 16,
    marginBottom: 14,
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: "800",
    color: "#0f172a",
    marginBottom: 4,
  },
  sectionSubtitle: {
    fontSize: 12,
    color: "#64748b",
    marginBottom: 14,
    fontWeight: "600",
  },
  tankInlineRow: {
    flexDirection: "row",
    borderLeftWidth: 4,
    paddingLeft: 10,
    marginBottom: 16,
    paddingVertical: 6,
    gap: 12,
    alignItems: "flex-start",
  },
  tankAnimSlot: {
    paddingTop: 4,
  },
  tankInlineText: {
    flex: 1,
  },
  tankDetailTitle: {
    fontSize: 15,
    fontWeight: "800",
    color: "#0f172a",
    marginBottom: 8,
  },
  detailLine: {
    marginBottom: 6,
  },
  detailLabel: {
    fontSize: 11,
    fontWeight: "700",
    color: "#64748b",
    textTransform: "uppercase",
    letterSpacing: 0.4,
    marginBottom: 2,
  },
  detailValue: {
    fontSize: 14,
    color: "#1e293b",
    lineHeight: 20,
    fontWeight: "500",
  },
  equipmentInlineRow: {
    flexDirection: "row",
    borderLeftWidth: 4,
    paddingLeft: 10,
    marginBottom: 16,
    paddingVertical: 6,
    gap: 10,
    alignItems: "flex-start",
  },
  pumpAnimSlot: {
    paddingTop: 2,
  },
  equipmentText: {
    flex: 1,
  },
  equipmentHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 4,
  },
  equipmentTitle: {
    fontSize: 15,
    fontWeight: "800",
    color: "#0f172a",
    flex: 1,
    paddingRight: 8,
  },
  riskBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  riskBadgeText: {
    fontSize: 10,
    fontWeight: "800",
    color: "#fff",
  },
  equipmentMeta: {
    fontSize: 13,
    color: "#475569",
    lineHeight: 19,
    marginBottom: 4,
  },
  metricsRow: {
    flexDirection: "row",
    gap: 12,
    marginTop: 4,
    marginBottom: 4,
  },
  metricInline: {
    fontSize: 12,
    fontWeight: "700",
    color: "#0f172a",
  },
  signalsBlock: {
    marginTop: 4,
  },
  signalsTitle: {
    fontSize: 11,
    fontWeight: "700",
    color: "#64748b",
    textTransform: "uppercase",
    marginBottom: 4,
  },
  signalLine: {
    fontSize: 13,
    color: "#334155",
    lineHeight: 19,
    marginBottom: 2,
  },

  workforceRow: {
    marginTop: 6,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: "rgba(100,116,139,0.25)",
  },
  workforceName: {
    fontSize: 13,
    fontWeight: "800",
    color: "#0f172a",
    marginBottom: 4,
  },
  workforceDetail: {
    fontSize: 13,
    color: "#334155",
    lineHeight: 19,
    marginBottom: 2,
  },
});
