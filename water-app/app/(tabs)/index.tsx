import React, { useEffect, useState, useRef, useMemo } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Animated,
  TouchableOpacity,
  LayoutAnimation,
  Platform,
  UIManager,
} from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { requestNotificationPermissions } from "../../notifications/notifications";
import { useSupervisorData } from "../context/SupervisorDataContext";
import {
  formatPumpTankLabel,
  getTasks,
  getPrimaryTank,
  getSortedTankInsights,
  getFixedOrderMaintenance,
  getPumpInsight,
  tankSlotIndex,
  summarizeStorageStates,
  countAlertSeverity,
  formatEquipmentStatusStrip,
  generateOperationalSummary,
  getWorstEquipmentSummary,
  buildLeadershipAlertPopup,
  buildWorkflowDemoContext,
  buildWorkforceSnapshot,
  collectPredictiveAlertKeys,
  diffNewAlertKeys,
  pickTaskForPriorityAlert,
  type LeadershipAlertPopup,
  type WorkflowDemoContext,
  type WorkflowTaskInfo,
} from "../../services/api";
import AnimatedTankCell from "../../components/AnimatedTankCell";
import AnimatedPumpCell from "../../components/AnimatedPumpCell";
import DashboardAccordionSection from "../../components/DashboardAccordionSection";
import DashboardHeader from "../../components/DashboardHeader";
import TaskWorkflowVisualization from "../../components/TaskWorkflowVisualization";
import WorkflowPopupModal from "../../components/WorkflowPopupModal";
import LeadershipAlertModal from "../../components/LeadershipAlertModal";
import DemoControlsPanel from "../../components/DemoControlsPanel";

type HubSection = "storage" | "equipment" | "predictive" | "alerts" | "operations";

export default function Dashboard() {
  const router = useRouter();
  const { data: sharedSupervisor, lastFetchedAt, loading: supervisorLoading } =
    useSupervisorData();
  const lastTasksFetchRef = useRef<number>(0);
  const [level, setLevel] = useState(0);
  const [status, setStatus] = useState("GOOD");
  const [tasks, setTasks] = useState<any[]>([]);
  const [forecast, setForecast] = useState<any>(null);
  const [notifCount, setNotifCount] = useState(0);
  const [aiSummary, setAiSummary] = useState<string | null>(null);
  const [aiReasoning, setAiReasoning] = useState<string | null>(null);
  const [aiPriority, setAiPriority] = useState<string | null>(null);
  const [aiAction, setAiAction] = useState<string | null>(null);
  const [riskScore, setRiskScore] = useState<number>(0);
  const [riskLevel, setRiskLevel] = useState<string>("LOW");
  const [supervisorAnalysis, setSupervisorAnalysis] = useState<string | null>(null);
  const [workflowTask, setWorkflowTask] = useState<WorkflowTaskInfo | null>(null);
  const [workflowContext, setWorkflowContext] = useState<WorkflowDemoContext | null>(null);
  const [showWorkflowPopup, setShowWorkflowPopup] = useState(false);
  const [workflowDemoEnabled, setWorkflowDemoEnabled] = useState(false);
  const [alertNotificationsEnabled, setAlertNotificationsEnabled] = useState(false);
  const [leadershipAlert, setLeadershipAlert] =
    useState<LeadershipAlertPopup | null>(null);
  const [showLeadershipAlert, setShowLeadershipAlert] = useState(false);
  const lastAlertKeysRef = useRef<string>("");
  const alertBaselineReadyRef = useRef(false);
  const [createdTasks, setCreatedTasks] = useState<any[]>([]); // Store created tasks
  const [pumpStatus, setPumpStatus] = useState<any>(null);
  const [primaryTankId, setPrimaryTankId] = useState<string | null>(null);
  const [multiTankInsights, setMultiTankInsights] = useState<any[]>([]);
  const [multiPumpInsights, setMultiPumpInsights] = useState<any[]>([]);
  const [multiMaintenance, setMultiMaintenance] = useState<any[]>([]);
  const [supervisorData, setSupervisorData] = useState<any>(null);
  const [langgraphReason, setLanggraphReason] = useState<string | null>(null);
  const [expandedTankId, setExpandedTankId] = useState<string | null>(null);
  const [assignedTechnician, setAssignedTechnician] = useState<string>("Technician not assigned");
  const cardAnim = useRef(new Animated.Value(0)).current;
  /** Previous level after at least one successful API read (avoids spurious pushes on first load). */
  const previousLevelRef = useRef<number | null>(null);
  const lastGoodLevelRef = useRef<number | null>(null);
  const previousPumpIssueRef = useRef<boolean>(false);
  const [aiTankBriefs, setAiTankBriefs] = useState<any[]>([]);
  const [aiSiteSummary, setAiSiteSummary] = useState<string | null>(null);
  const [expandedSection, setExpandedSection] = useState<HubSection | null>(
    "storage"
  );

  const toggleSection = (section: HubSection) => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setExpandedSection((prev) => (prev === section ? null : section));
  };

  const getStatus = (pct: number) => {
    if (pct <= 20) return "CRITICAL";
    if (pct <= 50) return "LOW";
    return "NORMAL";
  };

  const tankLevelColor = (levelState: string) => {
    const s = String(levelState || "").toUpperCase();
    if (s === "CRITICAL") return "#ef4444";
    if (s === "LOW") return "#f59e0b";
    return "#22c55e";
  };

  const tankCardStyle = (levelState: string) => {
    const s = String(levelState || "").toUpperCase();
    if (s === "CRITICAL") {
      return { borderLeftColor: "#ef4444", backgroundColor: "#fef2f2" };
    }
    if (s === "LOW") {
      return { borderLeftColor: "#f59e0b", backgroundColor: "#fffbeb" };
    }
    return { borderLeftColor: "#22c55e", backgroundColor: "#f0fdf4" };
  };

  const openWorkflowPopup = (task: WorkflowTaskInfo, data: any) => {
    setWorkflowTask(task);
    setWorkflowContext(buildWorkflowDemoContext(data, task));
    setShowWorkflowPopup(true);
  };

  const showAlignedAlertPopup = (data: any) => {
    const popup = buildLeadershipAlertPopup(data);
    if (!popup) return;
    setLeadershipAlert(popup);
    setShowLeadershipAlert(true);
  };

  const maybeShowAlignedAlertPopup = (data: any) => {
    if (!alertNotificationsEnabled) return;
    const keys = collectPredictiveAlertKeys(data).sort().join(";");
    if (!alertBaselineReadyRef.current) {
      alertBaselineReadyRef.current = true;
      lastAlertKeysRef.current = keys;
      return;
    }
    const newKeys = diffNewAlertKeys(lastAlertKeysRef.current, collectPredictiveAlertKeys(data));
    lastAlertKeysRef.current = keys;
    if (newKeys.length === 0) return;
    showAlignedAlertPopup(data);
  };

  const handleWorkflowDemoToggle = (enabled: boolean) => {
    setWorkflowDemoEnabled(enabled);
    if (!enabled) {
      setShowWorkflowPopup(false);
      return;
    }
    if (!supervisorData) return;
    const task = pickTaskForPriorityAlert(supervisorData);
    if (task) {
      LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
      setExpandedSection("operations");
      openWorkflowPopup(task, supervisorData);
    }
  };

  const handleAlertNotificationsToggle = (enabled: boolean) => {
    setAlertNotificationsEnabled(enabled);
    if (!enabled) {
      setShowLeadershipAlert(false);
      alertBaselineReadyRef.current = false;
      lastAlertKeysRef.current = "";
      return;
    }
    alertBaselineReadyRef.current = false;
    if (supervisorData) {
      showAlignedAlertPopup(supervisorData);
    }
  };

  const handleWorkflowPopupClose = () => {
    setShowWorkflowPopup(false);
    setWorkflowDemoEnabled(false);
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setExpandedSection("operations");
  };

  const applySupervisorSnapshot = async (tankData: any) => {
    if (!tankData) return;
    try {
      const tankRes = { ok: tankData?.status === "ok" };
      setSupervisorData(tankData);

      setMultiTankInsights(getSortedTankInsights(tankData));
      setMultiPumpInsights(
        Array.isArray(tankData?.multi_pump_insights)
          ? tankData.multi_pump_insights
          : []
      );
      setMultiMaintenance(
        Array.isArray(tankData?.multi_maintenance)
          ? tankData.multi_maintenance
          : []
      );

      const tankStatus = tankData?.tank_status;
      const rawPct = tankStatus?.level_percentage;
      const parsedPct =
        typeof rawPct === "number"
          ? rawPct
          : parseFloat(String(rawPct ?? ""));
      const tankValid =
        tankRes.ok &&
        tankStatus &&
        Number.isFinite(parsedPct);

      if (!tankValid) {
        console.warn("🔴 Bad tank response; keeping last known level if any");
        if (lastGoodLevelRef.current != null) {
          setLevel(lastGoodLevelRef.current);
        }
      } else {
        setAiSummary(tankData.ai_summary || null);
        setAiReasoning(tankData.ai_reasoning || null);
        setAiPriority(tankData.ai_priority || null);
        setAiAction(tankData.ai_action || null);
        setCreatedTasks(tankData.created_tasks || []); // Capture created tasks

        setAiSiteSummary(tankData.ai_site_summary || null);
        setAiTankBriefs(
          Array.isArray(tankData.ai_tank_briefs) ? tankData.ai_tank_briefs : []
        );
        const primaryFromInsights = getPrimaryTank(tankData);
        setPrimaryTankId(primaryFromInsights?.tank_id ?? null);
        const displayPct = primaryFromInsights?.level_percentage ?? parsedPct;
        const displayState =
          primaryFromInsights?.level_state ||
          String(tankStatus.level_state || "");
        const displayTankId =
          primaryFromInsights?.tank_id ||
          String(tankStatus.tank_id || "TANK");

        const lg = tankData.langgraph;
        if (lg?.status === "disabled") {
          setLanggraphReason(lg.reason || "LangGraph disabled for demo consistency");
          setSupervisorAnalysis(null);
        } else {
          setLanggraphReason(null);
          setSupervisorAnalysis(lg?.supervisor_analysis || null);
        }
        const maintenance = tankData?.maintenance;
        const mergedRiskScore =
          typeof maintenance?.risk_score === "number"
            ? maintenance.risk_score
            : lg?.status !== "disabled" && typeof lg?.maintenance_risk_score === "number"
            ? lg.maintenance_risk_score
            : 0;
        const mergedRiskLevel =
          maintenance?.risk_level ||
          (lg?.status !== "disabled" ? lg?.maintenance_risk_level : null) ||
          "LOW";
        setRiskScore(mergedRiskScore);
        setRiskLevel(mergedRiskLevel);

        setPumpStatus(tankData.pump_status || null);
        const currentAlerts = Array.isArray(tankData.alerts) ? tankData.alerts : [];
        const pumpAlert = currentAlerts.find((a: any) => a?.asset === "PUMP");
        const routedAssignment = tankData?.technician_assignment || null;
        const routedTech = routedAssignment?.technician_name;
        setAssignedTechnician(
          routedTech && routedAssignment?.scope === "site"
            ? routedTech
            : routedTech || ""
        );
        const pct = displayPct;
        const levelState = displayState;
        const tankId = displayTankId;

        lastGoodLevelRef.current = pct;
        setLevel(pct);
        setStatus(getStatus(pct));
        setForecast(tankData.forecast);

        previousLevelRef.current = pct;

        const pump = tankData?.pump_status || {};
        const pumpSignals = pump?.signals || {};
        const maintenanceRiskLevel = String(
          tankData?.maintenance?.risk_level || tankData?.langgraph?.maintenance_risk_level || "LOW"
        ).toUpperCase();
        const pumpHasIssue =
          !!pumpSignals.high_vibration ||
          !!pumpSignals.high_temperature ||
          !!pumpSignals.low_pressure ||
          !!pumpSignals.low_flow ||
          maintenanceRiskLevel === "HIGH" ||
          maintenanceRiskLevel === "CRITICAL";
        previousPumpIssueRef.current = pumpHasIssue;
      }

      const now = Date.now();
      if (now - lastTasksFetchRef.current > 60000) {
        lastTasksFetchRef.current = now;
        const taskData = await getTasks(50);
        setTasks(Array.isArray(taskData) ? taskData : taskData ? [taskData] : []);
      }

      const notifs = Array.isArray(tankData?.notifications)
        ? tankData.notifications
        : [];
      setNotifCount(notifs.filter((n: any) => !n?.read).length);

      if (tankData?.status === "ok" || tankData?.multi_tank_insights?.length) {
        maybeShowAlignedAlertPopup(tankData);
      }
    } catch (e) {
      console.error("🔴 API Error:", e);
    }
  };

  const openTank = (tid: string) => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setExpandedTankId(tid);
  };

  const closeTank = () => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setExpandedTankId(null);
  };

  useEffect(() => {
    if (
      Platform.OS === "android" &&
      UIManager.setLayoutAnimationEnabledExperimental
    ) {
      UIManager.setLayoutAnimationEnabledExperimental(true);
    }
    requestNotificationPermissions();

    Animated.timing(cardAnim, {
      toValue: 1,
      duration: 450,
      useNativeDriver: true,
    }).start();
  }, []);

  useEffect(() => {
    if (sharedSupervisor) {
      applySupervisorSnapshot(sharedSupervisor);
    }
  }, [sharedSupervisor]);

  const pumpSignals = pumpStatus?.signals || {};
  const hasPumpIssue =
    multiMaintenance.some((m: any) => {
      const r = String(m?.risk_level || "LOW").toUpperCase();
      return r === "HIGH" || r === "CRITICAL";
    }) ||
    !!pumpSignals.high_vibration ||
    !!pumpSignals.high_temperature ||
    !!pumpSignals.low_pressure ||
    !!pumpSignals.low_flow;
  const siteDispatch = supervisorData?.technician_assignment;
  const siteTechName = siteDispatch?.technician_name || "";
  const tankActionText =
    level <= 20
      ? "Emergency resupply scheduled for primary storage."
      : level <= 50
      ? "Schedule resupply and monitor primary storage level."
      : "System stable. Keep monitoring.";
  const pumpSummaryLevel = String(riskLevel || pumpStatus?.condition || "LOW").toUpperCase();
  const pumpBadgeColor =
    pumpSummaryLevel === "CRITICAL"
      ? "#ef4444"
      : pumpSummaryLevel === "HIGH"
      ? "#f59e0b"
      : pumpSummaryLevel === "MEDIUM"
      ? "#eab308"
      : "#22c55e";
  const allVisibleTasks = [...createdTasks, ...tasks];
  const topTask =
    allVisibleTasks.sort((a, b) => {
      const order: Record<string, number> = {
        CRITICAL: 4,
        HIGH: 3,
        MEDIUM: 2,
        LOW: 1,
      };
      const prio = (order[b?.priority] || 0) - (order[a?.priority] || 0);
      if (prio !== 0) return prio;
      const bt = new Date(b?.created_at || 0).getTime();
      const at = new Date(a?.created_at || 0).getTime();
      return bt - at;
    })[0] || null;
  const toPharmaCopy = (text: string) =>
    text
      .replace(/Water level/gi, "Capacity level")
      .replace(/water level/gi, "capacity level")
      .replace(/tanker refill/gi, "material refill")
      .replace(/refill/gi, "resupply")
      .replace(/outage/gi, "supply disruption");
  const analysisCopy = toPharmaCopy(String(aiSummary || ""));
  const reasoningCopy = aiReasoning ? toPharmaCopy(String(aiReasoning)) : null;
  const actionCopy = String(aiAction || "")
    .replace(/emergency_refill/gi, "emergency_resupply")
    .replace(/schedule_refill/gi, "schedule_resupply");

  const fixedTanks = getSortedTankInsights(
    supervisorData || { multi_tank_insights: multiTankInsights }
  );
  const fixedEquipment = getFixedOrderMaintenance(
    supervisorData || { multi_maintenance: multiMaintenance }
  );

  const selectedTank =
    expandedTankId != null
      ? fixedTanks.find((t) => String(t.tank_id) === expandedTankId)
      : null;

  const selectedForecast =
    selectedTank && supervisorData?.multi_forecasts
      ? (supervisorData.multi_forecasts as any[]).find(
          (f) => String(f.tank_id) === String(selectedTank.tank_id)
        )
      : null;

  const pumpsForTank = (tankId: string) => {
    if (!supervisorData) return [];
    return multiPumpInsights.filter((p) => {
      const maint = multiMaintenance.find(
        (m: any) => String(m.pump_id) === String(p.pump_id)
      );
      const linked = formatPumpTankLabel(
        supervisorData,
        String(p.pump_id),
        maint?.tank_id
      );
      return linked.includes(`Tank ${tankId}`);
    });
  };

  const storageSummary = summarizeStorageStates(fixedTanks);
  const alertCounts = supervisorData
    ? countAlertSeverity(supervisorData)
    : { critical: 0, high: 0, total: 0 };
  const equipmentSummary = supervisorData
    ? formatEquipmentStatusStrip(supervisorData)
    : "Equipment —";
  const predictiveSummary =
    aiSiteSummary?.slice(0, 72) ||
    (aiTankBriefs.length
      ? `${aiTankBriefs.length} unit briefs ready`
      : "Predictive models monitoring");
  const alertsSummary =
    alertCounts.total > 0
      ? `${alertCounts.critical} critical · ${alertCounts.high} attention`
      : "No active alerts";
  const operationsSummary = topTask
    ? `${topTask.priority}: ${topTask.title}`
    : tankActionText;
  const opsSummaryLine = supervisorData
    ? generateOperationalSummary(supervisorData)
    : "";

  const workforce = useMemo(() => {
    if (!supervisorData) {
      return { rows: [], availableCount: 0, assignedCount: 0 };
    }
    return buildWorkforceSnapshot(supervisorData);
  }, [supervisorData]);

  const hubFooterLink = (
    label: string,
    route: "/(tabs)/notifications" | "/(tabs)/tasks" | "/(tabs)/details" | "/(tabs)/history"
  ) => (
    <TouchableOpacity onPress={() => router.push(route)} style={styles.hubLink}>
      <Text style={styles.hubLinkText}>{label}</Text>
      <Ionicons name="arrow-forward" size={16} color="#0284c7" />
    </TouchableOpacity>
  );

  return (
    <LinearGradient
      colors={["#0ea5e9", "#e0f2fe"]}
      style={{ flex: 1 }}
    >
      <ScrollView contentContainerStyle={styles.container}>
        <DashboardHeader
          notifCount={notifCount}
          lastFetchedAt={lastFetchedAt}
          siteLiveStatus={
            supervisorData?.site_live_status || sharedSupervisor?.site_live_status
          }
          onNotificationsPress={() => router.push("/(tabs)/notifications")}
        />

        {supervisorLoading && !sharedSupervisor ? (
          <Text style={styles.connectingBanner}>Connecting to supervisor API…</Text>
        ) : null}

        <View style={styles.statusStrip}>
          <Text style={styles.statusStripText}>{storageSummary}</Text>
          <Text style={styles.statusStripDivider}>|</Text>
          <Text style={styles.statusStripText}>
            {supervisorData ? getWorstEquipmentSummary(supervisorData) : "Equipment —"}
          </Text>
        </View>

        <Text style={styles.hubTitle}>Operations Hub</Text>
        <Text style={styles.hubSubtitle}>BLD_001 · Operations view</Text>
        <DemoControlsPanel
          workflowEnabled={workflowDemoEnabled}
          alertsEnabled={alertNotificationsEnabled}
          onWorkflowToggle={handleWorkflowDemoToggle}
          onAlertsToggle={handleAlertNotificationsToggle}
          disabled={!supervisorData}
        />

        <DashboardAccordionSection
          id="storage"
          title="Storage"
          icon="water"
          summary={storageSummary}
          expanded={expandedSection === "storage"}
          onToggle={() => toggleSection("storage")}
          accentColor="#0284c7"
          footer={hubFooterLink("Full diagnostics →", "/(tabs)/details")}
        >
          <View style={styles.storageSection}>
          <View style={styles.storageMain}>
            {primaryTankId ? (
              <Text style={styles.primaryTankHintDark}>
                Primary (lowest): {primaryTankId} · {level.toFixed(1)}%
              </Text>
            ) : null}
            {expandedTankId && selectedTank ? (
              <View style={styles.expandedBlock}>
                <TouchableOpacity style={styles.backBtn} onPress={closeTank}>
                  <Ionicons name="arrow-back" size={20} color="#0284c7" />
                  <Text style={styles.backTextDark}>All tanks</Text>
                </TouchableOpacity>

                <View style={styles.expandedRow}>
                  <View style={styles.heroSlot}>
                    <AnimatedTankCell
                      tank={selectedTank}
                      variant="hero"
                      tankIndex={tankSlotIndex(String(expandedTankId))}
                      isPrimary={
                        String(selectedTank.tank_id) === primaryTankId
                      }
                      onPress={closeTank}
                    />
                  </View>

                  <View style={styles.expandedRight}>
                    <View
                      style={[
                        styles.detailsPanel,
                        tankCardStyle(selectedTank.level_state),
                      ]}
                    >
                      <Text style={styles.detailsTitle}>
                        {selectedTank.tank_id} ·{" "}
                        {selectedTank.type || "Storage"}
                      </Text>
                      <Text style={styles.detailsPct}>
                        {Number(selectedTank.level_percentage).toFixed(1)}%
                        capacity
                      </Text>
                      <Text
                        style={[
                          styles.detailsState,
                          {
                            color: tankLevelColor(selectedTank.level_state),
                          },
                        ]}
                      >
                        {selectedTank.level_state}
                        {String(selectedTank.tank_id) === primaryTankId
                          ? " · Primary"
                          : ""}
                      </Text>
                      {selectedForecast ? (
                        <Text style={styles.detailsLine}>
                          Forecast: {selectedForecast.predicted_level ?? "—"}%
                          in {selectedForecast.horizon_hours ?? "—"}h
                          {selectedForecast.trend
                            ? ` (${selectedForecast.trend})`
                            : ""}
                        </Text>
                      ) : null}
                      {pumpsForTank(String(selectedTank.tank_id)).map(
                        (pump: any) => {
                          const pid = String(pump.pump_id || "");
                          const maint = multiMaintenance.find(
                            (m: any) => String(m.pump_id) === pid
                          );
                          return (
                            <Text key={pid} style={styles.detailsLine}>
                              {supervisorData
                                ? formatPumpTankLabel(
                                    supervisorData,
                                    pid,
                                    maint?.tank_id
                                  )
                                : `Pump ${pid}`}
                              : {pump.status}
                            </Text>
                          );
                        }
                      )}
                      <TouchableOpacity
                        style={styles.expandDetailsBtn}
                        onPress={() => router.push("/(tabs)/details")}
                      >
                        <Text style={styles.expandDetailsBtnText}>
                          Full details →
                        </Text>
                      </TouchableOpacity>
                    </View>

                    <View style={styles.miniStrip}>
                      {fixedTanks
                        .filter(
                          (t) => String(t.tank_id) !== expandedTankId
                        )
                        .map((tank) => {
                          const tid = String(tank.tank_id || "");
                          return (
                            <AnimatedTankCell
                              key={tid}
                              tank={tank}
                              variant="mini"
                              tankIndex={tankSlotIndex(tid)}
                              isPrimary={tid === primaryTankId}
                              onPress={() => openTank(tid)}
                            />
                          );
                        })}
                    </View>
                  </View>
                </View>
              </View>
            ) : (
              <View style={styles.gridFrame}>
                {fixedTanks.length > 0 ? (
                  <View style={styles.tankGrid}>
                    {fixedTanks.map((tank, index) => {
                      const tid = String(tank.tank_id || "");
                      const isLeft = index % 2 === 0;
                      const isTop = index < 2;
                      return (
                        <View
                          key={tid}
                          style={[
                            styles.gridSlot,
                            isLeft && styles.gridSlotRight,
                            isTop && styles.gridSlotBottom,
                          ]}
                        >
                          <AnimatedTankCell
                            tank={tank}
                            variant="grid"
                            tankIndex={tankSlotIndex(tid)}
                            isPrimary={tid === primaryTankId}
                            onPress={() => openTank(tid)}
                          />
                        </View>
                      );
                    })}
                  </View>
                ) : (
                  <Text style={styles.gridEmpty}>
                    Waiting for tank telemetry…
                  </Text>
                )}
              </View>
            )}
          </View>
        </View>
        </DashboardAccordionSection>

        <DashboardAccordionSection
          id="equipment"
          title="Equipment"
          icon="construct"
          summary={equipmentSummary}
          expanded={expandedSection === "equipment"}
          onToggle={() => toggleSection("equipment")}
          accentColor="#f59e0b"
        >
          {fixedEquipment.map((maint: any) => {
            const pid = String(maint.pump_id || "");
            const pump = supervisorData
              ? getPumpInsight(supervisorData, pid)
              : multiPumpInsights.find((p: any) => String(p.pump_id) === pid);
            return (
              <AnimatedPumpCell
                key={pid}
                pumpId={pid}
                tankId={maint?.tank_id ? String(maint.tank_id) : undefined}
                riskLevel={String(maint?.risk_level || "LOW")}
                status={pump?.status ? String(pump.status) : undefined}
                healthScore={maint?.health_score ?? pump?.health ?? null}
                vibration={maint?.vibration_mm_s ?? pump?.vibration_mm_s ?? null}
                temperature={
                  maint?.temperature_celsius ?? pump?.temperature_celsius ?? null
                }
              />
            );
          })}
          {hasPumpIssue || siteTechName ? (
            <View style={styles.equipSummaryBox}>
              <Text style={styles.equipSummaryTitle}>Site response</Text>
              {siteTechName ? (
                <>
                  <Text style={styles.equipSummaryLine}>
                    {siteTechName}
                    {Array.isArray(siteDispatch?.affected_pumps) &&
                    siteDispatch.affected_pumps.length
                      ? ` · equipment ${siteDispatch.affected_pumps.join(", ")}`
                      : ""}
                    {Array.isArray(siteDispatch?.affected_tanks) &&
                    siteDispatch.affected_tanks.length
                      ? ` · storage ${siteDispatch.affected_tanks.join(", ")}`
                      : ""}
                  </Text>
                  {Array.isArray(siteDispatch?.technician_assignments) &&
                  siteDispatch.technician_assignments.length > 1 ? (
                    <Text style={[styles.equipSummaryLine, { marginTop: 6 }]}>
                      {siteDispatch.technician_assignments
                        .map(
                          (a: any) =>
                            `${a.technician_name || "Technician"} → ${a.pump_id || "equipment"}`
                        )
                        .join(" · ")}
                    </Text>
                  ) : null}
                </>
              ) : (
                <Text style={styles.equipSummaryLine}>
                  Dispatch pending — monitoring active units
                </Text>
              )}
            </View>
          ) : (
            <Text style={styles.equipSummaryLine}>
              All pumps operating within normal range
            </Text>
          )}
        </DashboardAccordionSection>

        <DashboardAccordionSection
          id="predictive"
          title="Predictive insights"
          icon="analytics"
          summary={predictiveSummary}
          expanded={expandedSection === "predictive"}
          onToggle={() => toggleSection("predictive")}
          accentColor="#8b5cf6"
          footer={hubFooterLink("Full diagnostics →", "/(tabs)/details")}
        >
          <View style={styles.analysisHeader}>
            <Text style={styles.analysisTitleHub}>AI operations assessment</Text>
            <View
              style={[
                styles.riskBadge,
                {
                  backgroundColor:
                    riskLevel === "CRITICAL"
                      ? "#ef4444"
                      : riskLevel === "HIGH"
                      ? "#f59e0b"
                      : riskLevel === "MEDIUM"
                      ? "#eab308"
                      : "#22c55e",
                },
              ]}
            >
              <Text style={styles.riskBadgeText}>
                {(riskScore * 100).toFixed(0)}% operational risk
              </Text>
            </View>
          </View>
          {supervisorData?.agents_status ? (
            <Text style={styles.agentsStatusLine}>
              Agents · Forecast: {supervisorData.agents_status.forecast} · Maintenance:{" "}
              {supervisorData.agents_status.maintenance_workflow}
              {supervisorData.agents_status.langgraph_status === "real"
                ? " · LangGraph active"
                : ""}
            </Text>
          ) : null}
          {!!aiSiteSummary && (
            <Text style={styles.hubBodyText}>{toPharmaCopy(aiSiteSummary)}</Text>
          )}
          {aiTankBriefs.map((brief: any) => (
            <Text key={String(brief.tank_id)} style={styles.briefLineHub}>
              • {toPharmaCopy(String(brief.line || ""))}
            </Text>
          ))}
          {supervisorData?.multi_forecasts?.slice(0, 4).map((fc: any) => (
            <Text key={String(fc.tank_id)} style={styles.forecastLineHub}>
              {fc.tank_id}: demand {fc.demand_level}
              {fc.predicted_level != null
                ? ` · projected ${Number(fc.predicted_level).toFixed(1)}%`
                : ""}
            </Text>
          ))}
          {langgraphReason ? (
            <Text style={styles.langgraphNoteHub}>{langgraphReason}</Text>
          ) : null}
        </DashboardAccordionSection>

        <DashboardAccordionSection
          id="alerts"
          title="Alerts"
          icon="notifications"
          summary={alertsSummary}
          expanded={expandedSection === "alerts"}
          onToggle={() => toggleSection("alerts")}
          accentColor="#ef4444"
          footer={hubFooterLink("View all alerts →", "/(tabs)/notifications")}
        >
          <TouchableOpacity
            style={styles.alertCta}
            onPress={() => router.push("/(tabs)/notifications")}
          >
            <Text style={styles.alertCtaText}>
              {alertCounts.total > 0
                ? `${alertCounts.total} live alert(s) — open compliance view`
                : "All clear — open compliance view"}
            </Text>
          </TouchableOpacity>
        </DashboardAccordionSection>

        <DashboardAccordionSection
          id="operations"
          title="Operations"
          icon="list"
          summary={operationsSummary}
          expanded={expandedSection === "operations"}
          onToggle={() => toggleSection("operations")}
          accentColor="#06b6d4"
          footer={
            <View style={styles.hubFooterRow}>
              {hubFooterLink("View tasks →", "/(tabs)/tasks")}
              {hubFooterLink("History →", "/(tabs)/history")}
            </View>
          }
        >
          {opsSummaryLine ? (
            <Text style={styles.hubBodyText}>{opsSummaryLine}</Text>
          ) : null}

          {workforce.rows.length ? (
            <View style={styles.workforceCard}>
              <Text style={styles.workforceTitle}>Operations Workforce</Text>
              <Text style={styles.workforceSummaryLine}>
                Available: {workforce.availableCount} · Assigned:{" "}
                {workforce.assignedCount}
              </Text>

              {workforce.rows.map((t) => (
                <View
                  key={String(t.technician_name)}
                  style={styles.workforceRow}
                >
                  <Text style={styles.workforceName}>{t.technician_name}</Text>
                  <Text
                    style={[
                      styles.workforceStatus,
                      t.status === "Assigned"
                        ? styles.workforceStatusAssigned
                        : styles.workforceStatusAvailable,
                    ]}
                  >
                    {t.status}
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

          {topTask ? (
            <View style={styles.taskBox}>
              <Text style={styles.taskBoxTitle}>{topTask.title}</Text>
              <Text style={styles.taskBoxMeta}>
                Priority: {topTask.priority} · Status: {topTask.status || "OPEN"}
              </Text>
              <TaskWorkflowVisualization task={topTask} />
            </View>
          ) : (
            <Text style={styles.hubBodyText}>{tankActionText}</Text>
          )}
        </DashboardAccordionSection>

      </ScrollView>
      <LeadershipAlertModal
        visible={showLeadershipAlert}
        alert={leadershipAlert}
        onClose={() => setShowLeadershipAlert(false)}
      />
      <WorkflowPopupModal
        visible={showWorkflowPopup}
        task={workflowTask}
        context={workflowContext}
        onClose={handleWorkflowPopupClose}
      />
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    alignItems: "center",
    paddingTop: 60,
  },

  headerBand: {
    width: "100%",
    alignItems: "center",
    justifyContent: "center",
    paddingTop: 4,
    paddingBottom: 20,
    paddingHorizontal: 48,
    marginBottom: 10,
    position: "relative",
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.22)",
  },

  notifBtn: {
    position: "absolute",
    right: 20,
    top: 4,
    padding: 6,
  },

  titleCenter: {
    alignItems: "center",
    justifyContent: "center",
  },

  brandLine: {
    fontSize: 40,
    color: "#ffffff",
    textAlign: "center",
    textShadowColor: "rgba(2, 80, 120, 0.35)",
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 6,
  },

  brandPharma: {
    fontWeight: "300",
    letterSpacing: 2,
  },

  brandNet: {
    fontWeight: "800",
    letterSpacing: 5,
  },

  taglineRow: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 10,
    gap: 10,
  },

  taglineLine: {
    width: 28,
    height: 1,
    backgroundColor: "rgba(255,255,255,0.55)",
  },

  brandTagline: {
    fontSize: 11,
    fontWeight: "600",
    letterSpacing: 2.8,
    textTransform: "uppercase",
    color: "rgba(255,255,255,0.88)",
    textAlign: "center",
  },

  connectingBanner: {
    color: "rgba(255,255,255,0.9)",
    fontSize: 13,
    marginBottom: 8,
    fontWeight: "600",
  },

  statusStrip: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    alignItems: "center",
    gap: 8,
    width: "92%",
    marginBottom: 10,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: "rgba(255,255,255,0.18)",
  },
  statusStripText: {
    color: "#fff",
    fontSize: 12,
    fontWeight: "700",
  },
  statusStripDivider: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 12,
  },
  agentsStatusLine: {
    fontSize: 12,
    color: "#475569",
    fontWeight: "600",
    marginBottom: 8,
  },

  badge: {
    position: "absolute",
    right: -6,
    top: -6,
    backgroundColor: "red",
    borderRadius: 10,
    paddingHorizontal: 5,
  },

  badgeText: {
    color: "white",
    fontSize: 12,
  },

  sectionTitle: {
    fontSize: 18,
    marginVertical: 10,
    fontWeight: "600",
    color: "white",
  },

  tank: {
    width: 140,
    height: 260,
    borderWidth: 3,
    borderColor: "white",
    borderRadius: 30,
    overflow: "hidden",
    justifyContent: "flex-end",
    backgroundColor: "#e5e7eb", // Light gray background
    marginBottom: 20,
  },

  water: {
    width: "100%",
  },

  tankText: {
    position: "absolute",
    alignSelf: "center",
    top: "40%",
  },

  percent: {
    fontSize: 26,
    fontWeight: "bold",
    textAlign: "center",
    color: "black",
  },

  status: {
    fontSize: 18,
    fontWeight: "bold",
    textAlign: "center",
  },

  card: {
    width: "90%",
    backgroundColor: "white",
    padding: 15,
    borderRadius: 15,
    marginBottom: 15,
  },

  cardTitle: {
    fontSize: 16,
    fontWeight: "bold",
    marginBottom: 5,
  },

  cardSubtitle: {
    fontSize: 13,
    fontWeight: "600",
    marginTop: 8,
    marginBottom: 3,
    color: "#555",
  },

  // New Analysis Card Styles
  analysisCard: {
    width: "90%",
    backgroundColor: "rgba(255, 255, 255, 0.95)",
    padding: 15,
    borderRadius: 15,
    marginBottom: 15,
    borderLeftWidth: 4,
    borderLeftColor: "#3b82f6",
  },

  analysisHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 10,
  },

  analysisTitle: {
    fontSize: 16,
    fontWeight: "bold",
    color: "#111",
  },

  riskBadge: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },

  riskBadgeText: {
    color: "white",
    fontWeight: "700",
    fontSize: 12,
  },

  analysisText: {
    fontSize: 13,
    color: "#333",
    lineHeight: 20,
  },

  briefLine: {
    fontSize: 12,
    color: "#374151",
    lineHeight: 18,
    marginTop: 6,
  },

  hubTitle: {
    fontSize: 18,
    fontWeight: "800",
    color: "#ffffff",
    width: "92%",
    marginBottom: 4,
  },

  hubSubtitle: {
    fontSize: 11,
    color: "rgba(255,255,255,0.88)",
    width: "92%",
    marginBottom: 14,
    letterSpacing: 0.8,
    textTransform: "uppercase",
  },

  hubLink: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 4,
  },

  hubLinkText: {
    color: "#0284c7",
    fontWeight: "700",
    fontSize: 13,
  },

  hubFooterRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: 8,
  },

  sideTogglesRow: {
    flexDirection: "row",
    marginBottom: 10,
    gap: 8,
  },

  modeChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: "#e2e8f0",
    borderWidth: 1,
    borderColor: "#cbd5e1",
  },

  modeChipOn: {
    backgroundColor: "#0ea5e9",
    borderColor: "#0284c7",
  },

  modeChipText: {
    fontSize: 12,
    fontWeight: "700",
    color: "#475569",
  },

  modeChipTextOn: {
    color: "#ffffff",
  },

  primaryTankHintDark: {
    color: "#334155",
    fontSize: 12,
    marginBottom: 8,
    fontWeight: "600",
  },

  storageSection: {
    width: "100%",
    flexDirection: "column",
    alignItems: "stretch",
    marginBottom: 0,
  },

  storageMain: {
    width: "100%",
  },

  pumpRowHub: {
    borderTopWidth: 1,
    borderTopColor: "#e5e7eb",
    paddingVertical: 10,
  },

  pumpRowTitleHub: {
    fontWeight: "700",
    fontSize: 13,
    color: "#111",
  },

  pumpRowMetaHub: {
    fontSize: 11,
    color: "#555",
    marginTop: 4,
    lineHeight: 16,
  },

  equipSummaryBox: {
    marginTop: 10,
    padding: 12,
    backgroundColor: "#f8fafc",
    borderRadius: 10,
    borderLeftWidth: 3,
    borderLeftColor: "#f59e0b",
  },

  equipSummaryTitle: {
    fontWeight: "700",
    fontSize: 13,
    color: "#111",
  },

  equipSummaryLine: {
    fontSize: 12,
    color: "#555",
    marginTop: 4,
  },

  analysisTitleHub: {
    fontSize: 14,
    fontWeight: "800",
    color: "#111",
    flex: 1,
  },

  hubBodyText: {
    fontSize: 13,
    color: "#333",
    lineHeight: 20,
    marginBottom: 8,
  },

  briefLineHub: {
    fontSize: 12,
    color: "#374151",
    lineHeight: 18,
    marginBottom: 6,
  },

  forecastLineHub: {
    fontSize: 11,
    color: "#64748b",
    marginBottom: 4,
  },

  langgraphNoteHub: {
    fontSize: 11,
    color: "#64748b",
    fontStyle: "italic",
    marginTop: 6,
  },

  alertCta: {
    padding: 14,
    backgroundColor: "#fef2f2",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#fecaca",
  },

  alertCtaText: {
    fontSize: 13,
    fontWeight: "600",
    color: "#991b1b",
    textAlign: "center",
  },

  taskBox: {
    padding: 12,
    backgroundColor: "#f0f9ff",
    borderRadius: 10,
    marginBottom: 10,
    borderLeftWidth: 3,
    borderLeftColor: "#0284c7",
  },

  taskBoxTitle: {
    fontWeight: "700",
    fontSize: 14,
    color: "#111",
  },

  taskBoxMeta: {
    fontSize: 12,
    color: "#555",
    marginTop: 4,
  },

  workforceCard: {
    marginBottom: 10,
    backgroundColor: "#f8fafc",
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: "#e2e8f0",
  },
  workforceTitle: {
    fontSize: 14,
    fontWeight: "900",
    color: "#0f172a",
    marginBottom: 4,
  },
  workforceSummaryLine: {
    fontSize: 12,
    fontWeight: "700",
    color: "#334155",
    marginBottom: 8,
    lineHeight: 16,
  },
  workforceRow: {
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: "#e2e8f0",
  },
  workforceName: {
    fontSize: 12,
    fontWeight: "800",
    color: "#0f172a",
    marginBottom: 2,
  },
  workforceStatus: {
    fontSize: 12,
    fontWeight: "900",
    marginBottom: 4,
  },
  workforceStatusAssigned: {
    color: "#fbbf24",
  },
  workforceStatusAvailable: {
    color: "#22c55e",
  },
  workforceDetail: {
    fontSize: 11,
    color: "#334155",
    lineHeight: 16,
    marginBottom: 2,
  },

  gridEmpty: {
    color: "#64748b",
    fontSize: 13,
    padding: 28,
    width: "100%",
    textAlign: "center",
  },

  sideToggles: {
    width: 40,
    paddingTop: 36,
    gap: 8,
    alignItems: "center",
  },

  sideToggle: {
    width: 36,
    height: 44,
    borderRadius: 10,
    backgroundColor: "rgba(255,255,255,0.25)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.45)",
    alignItems: "center",
    justifyContent: "center",
  },

  sideToggleOn: {
    backgroundColor: "white",
    borderColor: "white",
  },

  sideToggleText: {
    fontSize: 9,
    fontWeight: "800",
    color: "rgba(255,255,255,0.95)",
    marginTop: 2,
  },

  sideToggleTextOn: {
    color: "#0ea5e9",
  },

  primaryTankHint: {
    color: "rgba(255,255,255,0.92)",
    fontSize: 12,
    marginBottom: 8,
  },

  gridFrame: {
    width: "100%",
    borderRadius: 16,
    backgroundColor: "rgba(255,255,255,0.12)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.28)",
    overflow: "hidden",
    padding: 4,
  },

  tankGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    width: "100%",
  },

  gridSlot: {
    width: "50%",
    minHeight: 200,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 8,
    paddingHorizontal: 4,
  },

  gridSlotRight: {
    borderRightWidth: StyleSheet.hairlineWidth,
    borderRightColor: "rgba(255,255,255,0.35)",
  },

  gridSlotBottom: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "rgba(255,255,255,0.35)",
  },

  expandedBlock: {
    width: "100%",
  },

  backBtn: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 10,
    gap: 6,
  },

  backText: {
    color: "#ffffff",
    fontSize: 14,
    fontWeight: "600",
  },

  backTextDark: {
    color: "#0284c7",
    fontSize: 14,
    fontWeight: "600",
  },

  expandedRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    width: "100%",
  },

  heroSlot: {
    flexShrink: 0,
    paddingRight: 8,
  },

  expandedRight: {
    flex: 1,
    minWidth: 0,
  },

  detailsPanel: {
    backgroundColor: "rgba(255,255,255,0.94)",
    borderRadius: 12,
    borderLeftWidth: 4,
    padding: 12,
    marginBottom: 10,
  },

  detailsTitle: {
    fontSize: 15,
    fontWeight: "800",
    color: "#111",
  },

  detailsPct: {
    fontSize: 22,
    fontWeight: "800",
    color: "#0f172a",
    marginTop: 6,
  },

  detailsState: {
    fontSize: 13,
    fontWeight: "700",
    marginTop: 4,
  },

  detailsLine: {
    fontSize: 11,
    color: "#555",
    marginTop: 6,
    lineHeight: 16,
  },

  miniStrip: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "flex-start",
    gap: 4,
  },

  wcLegend: {
    color: "rgba(255,255,255,0.9)",
    fontSize: 11,
    marginBottom: 10,
    width: "90%",
    textAlign: "center",
  },

  expandCard: {
    borderLeftWidth: 4,
  },

  expandHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 6,
  },

  expandTitle: {
    fontSize: 16,
    fontWeight: "800",
    color: "#111",
    flex: 1,
  },

  expandPct: {
    fontSize: 22,
    fontWeight: "800",
    color: "#111",
  },

  expandState: {
    fontSize: 14,
    fontWeight: "700",
    marginTop: 4,
  },

  expandDetail: {
    fontSize: 12,
    color: "#555",
    marginTop: 6,
    lineHeight: 18,
  },

  expandDetailsBtn: {
    marginTop: 12,
    alignSelf: "flex-start",
  },

  expandDetailsBtnText: {
    color: "#0ea5e9",
    fontWeight: "700",
    fontSize: 13,
  },

  langgraphNote: {
    color: "rgba(255,255,255,0.9)",
    fontSize: 12,
    fontStyle: "italic",
    marginBottom: 10,
    paddingHorizontal: 20,
    textAlign: "center",
  },

  tankRow: {
    marginBottom: 8,
  },

  tankCard: {
    borderLeftWidth: 4,
    borderRadius: 8,
    padding: 10,
  },

  tankExpandBlock: {
    marginTop: 8,
  },

  tankRowHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },

  tankRowId: {
    fontWeight: "700",
    fontSize: 14,
    color: "#111",
  },

  tankRowState: {
    fontWeight: "700",
    fontSize: 13,
  },

  tankRowDetail: {
    marginTop: 6,
    fontSize: 12,
    color: "#555",
    lineHeight: 18,
  },

  pumpRow: {
    borderTopWidth: 1,
    borderTopColor: "#e5e7eb",
    paddingVertical: 8,
  },

  pumpRowTitle: {
    fontWeight: "700",
    fontSize: 14,
    color: "#111",
  },

  pumpRowMeta: {
    fontSize: 12,
    color: "#555",
    marginTop: 4,
  },

  // Alert Modal Styles
  alertOverlay: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.7)",
    justifyContent: "center",
    alignItems: "center",
  },

  alertBox: {
    width: "85%",
    backgroundColor: "#fff",
    borderRadius: 20,
    padding: 25,
    borderWidth: 3,
    borderColor: "#ef4444",
    shadowColor: "#ef4444",
    shadowOpacity: 0.8,
    shadowRadius: 15,
    elevation: 10,
  },

  alertTitle: {
    fontSize: 24,
    fontWeight: "bold",
    color: "#ef4444",
    marginBottom: 10,
    textAlign: "center",
  },

  alertText: {
    fontSize: 16,
    fontWeight: "600",
    color: "#333",
    marginBottom: 8,
    textAlign: "center",
  },

  alertLevel: {
    fontSize: 20,
    fontWeight: "bold",
    color: "#dc2626",
    textAlign: "center",
    marginBottom: 12,
    backgroundColor: "#fee2e2",
    paddingVertical: 8,
    borderRadius: 8,
  },

  alertMessage: {
    fontSize: 13,
    color: "#666",
    lineHeight: 20,
    marginBottom: 15,
    fontStyle: "italic",
    backgroundColor: "#f5f5f5",
    padding: 10,
    borderRadius: 8,
  },

  alertTasksSection: {
    backgroundColor: "#fef2f2",
    borderLeftWidth: 4,
    borderLeftColor: "#ef4444",
    padding: 12,
    marginBottom: 15,
    borderRadius: 8,
  },

  alertSubtitle: {
    fontSize: 13,
    fontWeight: "bold",
    color: "#dc2626",
    marginBottom: 8,
  },

  alertTaskItem: {
    fontSize: 12,
    color: "#333",
    marginVertical: 4,
  },

  alertCloseBtn: {
    backgroundColor: "#ef4444",
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: "center",
  },

  alertCloseBtnText: {
    color: "white",
    fontSize: 16,
    fontWeight: "bold",
  },
});
