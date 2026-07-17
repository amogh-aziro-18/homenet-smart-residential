/**
 * Backend base URL — set EXPO_PUBLIC_API_URL in water-app/.env or edit fallback below.
 * Wrong IP → failed fetch → dashboard shows 0%.
 */
export const API_BASE_URL =
  (typeof process !== "undefined" &&
    process.env?.EXPO_PUBLIC_API_URL) ||
  "http://192.168.0.100:8000";

export type ViewMode = "latest" | "worst";

/** Fallback when MQTT pump list is empty */
export const FALLBACK_PUMP_TANK_MAP: Record<string, string> = {
  P001: "T001",
  P002: "T002",
  P003: "T003",
  C001: "T004",
};

export async function runSupervisor(
  tankMode: ViewMode = "latest",
  pumpMode: ViewMode = "latest"
) {
  const res = await fetch(
    `${API_BASE_URL}/water/run?building_id=BLD_001&mode=latest&tank_mode=${tankMode}&pump_mode=${pumpMode}`,
    { method: "POST" }
  );
  if (!res.ok) {
    throw new Error(`runSupervisor failed: ${res.status}`);
  }
  return res.json();
}

export function getPumpTankMap(data: any): Record<string, string> {
  const map: Record<string, string> = { ...FALLBACK_PUMP_TANK_MAP };
  const pumps = data?.system_state?.assets?.water?.pumps ?? [];
  for (const p of pumps) {
    if (p?.pump_id && p?.tank_id) {
      map[String(p.pump_id)] = String(p.tank_id);
    }
  }
  const maintenance = data?.multi_maintenance ?? [];
  for (const m of maintenance) {
    if (m?.pump_id && m?.tank_id) {
      map[String(m.pump_id)] = String(m.tank_id);
    }
  }
  return map;
}

export function resolvePumpTankId(
  data: any,
  pumpId: string,
  maintenanceTankId?: string | null
): string {
  const pid = String(pumpId);
  if (maintenanceTankId) {
    return String(maintenanceTankId);
  }
  const map = getPumpTankMap(data);
  return map[pid] || FALLBACK_PUMP_TANK_MAP[pid] || "—";
}

export function formatPumpTankLabel(
  data: any,
  pumpId: string,
  maintenanceTankId?: string | null
): string {
  const tankId = resolvePumpTankId(data, pumpId, maintenanceTankId);
  const equipmentLabel = String(pumpId || "").toUpperCase().startsWith("C")
    ? `Compressor ${pumpId}`
    : `Pump ${pumpId}`;
  return `${equipmentLabel} → Tank ${tankId}`;
}

export function getTechnicianForPump(data: any, pumpId: string): string | undefined {
  const pid = String(pumpId || "");
  const assignments = data?.technician_assignments ?? [];
  const match = assignments.find((a: any) => String(a?.pump_id || "") === pid);
  if (match?.technician_name) return String(match.technician_name);
  const fallback = data?.technician_assignment;
  if (String(fallback?.asset_id || "") === pid && fallback?.technician_name) {
    return String(fallback.technician_name);
  }
  return undefined;
}

export type WorkforceTechnicianStatus = "Available" | "Assigned";

export type WorkforceTechnicianRow = {
  technician_id?: string;
  technician_name: string;
  status: WorkforceTechnicianStatus;
  currentAssignmentTitle?: string;
  assignedAsset?: string;
  taskPriority?: string;
};

const TECHNICIAN_ROSTER: Array<{ technician_id: string; technician_name: string }> = [
  { technician_id: "TECH_001", technician_name: "Brad Pitt" },
  { technician_id: "TECH_002", technician_name: "Leonardo DiCaprio" },
  { technician_id: "TECH_003", technician_name: "Chris Hemsworth" },
  { technician_id: "TECH_004", technician_name: "Ryan Gosling" },
  { technician_id: "TECH_005", technician_name: "Tom Hanks" },
  { technician_id: "TECH_006", technician_name: "Denzel Washington" },
  { technician_id: "TECH_007", technician_name: "George Clooney" },
  { technician_id: "TECH_008", technician_name: "Matthew McConaughey" },
  { technician_id: "TECH_009", technician_name: "Harrison Ford" },
  { technician_id: "TECH_010", technician_name: "Robert Downey Jr." },
  { technician_id: "TECH_011", technician_name: "Will Smith" },
  { technician_id: "TECH_012", technician_name: "Christian Bale" },
];

function _priorityRank(priority: string | undefined | null): number {
  const p = String(priority || "").toUpperCase();
  if (p === "CRITICAL") return 0;
  if (p === "HIGH") return 1;
  if (p === "MEDIUM") return 2;
  if (p === "LOW") return 3;
  return 9;
}

function _taskCreatedAtMs(task: any): number {
  const raw = task?.created_at;
  if (!raw) return 0;
  const t = new Date(raw).getTime();
  return Number.isNaN(t) ? 0 : t;
}

function _pickHighestPriorityTask(tasks: any[]): any | null {
  if (!tasks.length) return null;
  const ordered = [...tasks].sort((a, b) => {
    const pa = _priorityRank(a?.priority);
    const pb = _priorityRank(b?.priority);
    if (pa !== pb) return pa - pb;
    return _taskCreatedAtMs(b) - _taskCreatedAtMs(a);
  });
  return ordered[0] || null;
}

export function getActiveTasksSnapshot(data: any): any[] {
  const list = [...(data?.created_tasks || []), ...(data?.tasks || [])];
  const seen = new Set<string>();
  const out: any[] = [];
  for (const t of list) {
    const key = String(t?.task_id || t?.title || "");
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const status = String(t?.status || "OPEN").toUpperCase();
    if (status !== "OPEN") continue;
    out.push(t);
  }
  return out;
}

function _maintenancePriorityForAsset(data: any, assetId: string): string {
  const maint = (data?.multi_maintenance || []).find(
    (m: any) => String(m.pump_id || "") === String(assetId)
  );
  const risk = String(maint?.risk_level || "").toUpperCase();
  if (risk === "CRITICAL" || risk === "HIGH" || risk === "MEDIUM" || risk === "LOW") {
    return risk;
  }
  return "HIGH";
}

function _applyDispatchRow(
  row: WorkforceTechnicianRow,
  dispatch: any,
  activeTasks: any[],
  data: any
): void {
  const pumpId = String(dispatch?.pump_id || "");
  const pumpTasks = activeTasks.filter((t) => String(t?.asset_id || "") === pumpId);
  const topTask = _pickHighestPriorityTask(pumpTasks);

  row.status = "Assigned";
  if (topTask) {
    row.currentAssignmentTitle = String(topTask.title || "");
    row.assignedAsset = pumpId;
    row.taskPriority = topTask.priority ? String(topTask.priority) : undefined;
    return;
  }

  row.currentAssignmentTitle = String(dispatch?.task_type || "Inspect Equipment");
  row.assignedAsset = pumpId || undefined;
  row.taskPriority = pumpId ? _maintenancePriorityForAsset(data, pumpId) : "HIGH";
}

/**
 * Build workforce visibility from supervisor snapshot:
 * - Full roster from technicians.csv (frontend mirror)
 * - Dispatch state from technician_assignments (pump ownership)
 * - Task details from OPEN tasks when present
 */
export function buildWorkforceSnapshot(data: any): {
  rows: WorkforceTechnicianRow[];
  availableCount: number;
  assignedCount: number;
} {
  const activeTasks = getActiveTasksSnapshot(data);
  const assignments = Array.isArray(data?.technician_assignments)
    ? data.technician_assignments
    : [];
  const siteResponderName = data?.technician_assignment?.technician_name
    ? String(data.technician_assignment.technician_name)
    : assignments[0]?.technician_name
    ? String(assignments[0].technician_name)
    : undefined;

  const backendNames = assignments
    .map((a: any) => (a?.technician_name ? String(a.technician_name) : ""))
    .filter((v: string) => v.length > 0);

  const technicianNames = Array.from(
    new Set([
      ...TECHNICIAN_ROSTER.map((t) => t.technician_name),
      ...backendNames,
      ...(siteResponderName ? [siteResponderName] : []),
    ])
  );

  const idByName = new Map<string, string>();
  for (const t of TECHNICIAN_ROSTER) idByName.set(t.technician_name, t.technician_id);
  for (const a of assignments) {
    if (a?.technician_name && a?.technician_id) {
      idByName.set(String(a.technician_name), String(a.technician_id));
    }
  }
  if (data?.technician_assignment?.technician_name && data?.technician_assignment?.technician_id) {
    idByName.set(
      String(data.technician_assignment.technician_name),
      String(data.technician_assignment.technician_id)
    );
  }

  const byName = new Map<string, WorkforceTechnicianRow>();
  const dispatched = new Set<string>();

  for (const name of technicianNames) {
    byName.set(name, {
      technician_id: idByName.get(name),
      technician_name: name,
      status: "Available",
    });
  }

  const pumpIds = new Set<string>(
    assignments.map((a: any) => (a?.pump_id ? String(a.pump_id) : "")).filter(Boolean)
  );

  // Pump dispatch from technician_assignments — each row is an active assignment.
  for (const dispatch of assignments) {
    const name = dispatch?.technician_name ? String(dispatch.technician_name) : "";
    if (!name) continue;
    let row = byName.get(name);
    if (!row) {
      row = {
        technician_id: dispatch?.technician_id ? String(dispatch.technician_id) : undefined,
        technician_name: name,
        status: "Available",
      };
      byName.set(name, row);
    }
    _applyDispatchRow(row, dispatch, activeTasks, data);
    dispatched.add(name);
  }

  // Tank / storage OPEN tasks go to site responder when not already on pump dispatch.
  for (const t of activeTasks) {
    const assetId = String(t?.asset_id || "");
    if (!assetId || pumpIds.has(assetId)) continue;
    if (!siteResponderName) continue;

    const row = byName.get(siteResponderName);
    if (!row) continue;
    if (dispatched.has(siteResponderName)) continue;

    row.status = "Assigned";
    row.currentAssignmentTitle = String(t.title || "");
    row.assignedAsset = assetId;
    row.taskPriority = t.priority ? String(t.priority) : undefined;
    dispatched.add(siteResponderName);
    break;
  }

  const rows = [...byName.values()].sort((a, b) => {
    const sa = a.status === "Assigned" ? 0 : 1;
    const sb = b.status === "Assigned" ? 0 : 1;
    if (sa !== sb) return sa - sb;
    return String(a.technician_name).localeCompare(String(b.technician_name));
  });

  const assignedCount = rows.filter((r) => r.status === "Assigned").length;
  const availableCount = rows.filter((r) => r.status === "Available").length;

  return { rows, availableCount, assignedCount };
}

export function findAssignedTechnicianForTask(data: any, task: any): string | undefined {
  if (!task) return undefined;
  const taskId = task?.task_id ? String(task.task_id) : "";
  const assetId = task?.asset_id ? String(task.asset_id) : "";

  const assignments = Array.isArray(data?.technician_assignments)
    ? data.technician_assignments
    : [];

  const pumpMatch = assignments.find(
    (a: any) => String(a?.pump_id || "") === String(assetId || "") && a?.technician_name
  );
  if (pumpMatch?.technician_name) return String(pumpMatch.technician_name);

  const activeTasks = getActiveTasksSnapshot(data);
  const activeTask =
    (taskId && activeTasks.find((t) => String(t?.task_id) === taskId)) ||
    (assetId && activeTasks.find((t) => String(t?.asset_id) === assetId)) ||
    null;

  if (!activeTask) return undefined;

  const siteResponderName = data?.technician_assignment?.technician_name
    ? String(data.technician_assignment.technician_name)
    : assignments[0]?.technician_name
    ? String(assignments[0].technician_name)
    : undefined;

  const pumpIds = new Set(
    assignments.map((a: any) => (a?.pump_id ? String(a.pump_id) : "")).filter(Boolean)
  );
  if (!pumpIds.has(String(assetId || "")) && siteResponderName) {
    return siteResponderName;
  }

  return undefined;
}

/** Technician dispatched to an asset via technician_assignments (pump/compressor). */
export function getTechnicianForAsset(data: any, assetId?: string): string | undefined {
  if (!assetId) return undefined;
  const assignments = Array.isArray(data?.technician_assignments)
    ? data.technician_assignments
    : [];
  const match = assignments.find(
    (a: any) => String(a?.pump_id || "") === String(assetId) && a?.technician_name
  );
  return match?.technician_name ? String(match.technician_name) : undefined;
}

export type TankInsight = {
  tank_id: string;
  type?: string;
  level_percentage: number;
  level_state: string;
};

export function getPrimaryTank(data: any): TankInsight | null {
  const insights = Array.isArray(data?.multi_tank_insights)
    ? data.multi_tank_insights
    : [];
  if (insights.length > 0) {
    const lowest = [...insights].sort(
      (a, b) =>
        Number(a.level_percentage ?? 0) - Number(b.level_percentage ?? 0)
    )[0];
    return {
      tank_id: String(lowest.tank_id || ""),
      type: lowest.type,
      level_percentage: Number(lowest.level_percentage ?? 0),
      level_state: String(lowest.level_state || "NORMAL"),
    };
  }
  const ts = data?.tank_status;
  if (ts?.tank_id != null) {
    return {
      tank_id: String(ts.tank_id),
      type: ts.type,
      level_percentage: Number(ts.level_percentage ?? 0),
      level_state: String(ts.level_state || "NORMAL"),
    };
  }
  return null;
}

const TANK_TYPE_LABEL: Record<string, string> = {
  PW: "Purified Water",
  WFI: "WFI",
  SOLVENT: "Solvent",
  NITROGEN: "Nitrogen",
};

export function tankTypeLabel(type?: string): string {
  const key = String(type || "").toUpperCase();
  return TANK_TYPE_LABEL[key] || type || "Storage";
}

const TANK_STATE_ORDER: Record<string, number> = {
  CRITICAL: 0,
  LOW: 1,
  NORMAL: 2,
};

const PUMP_RISK_ORDER: Record<string, number> = {
  CRITICAL: 0,
  HIGH: 1,
  MEDIUM: 2,
  LOW: 3,
};

export function tankStatePriority(state: string): number {
  return TANK_STATE_ORDER[String(state || "").toUpperCase()] ?? 9;
}

export function pumpRiskPriority(risk: string): number {
  return PUMP_RISK_ORDER[String(risk || "").toUpperCase()] ?? 9;
}

export function sortTanksByPriority(tanks: any[]): any[] {
  return [...tanks].sort((a, b) => {
    const pa = tankStatePriority(a.level_state);
    const pb = tankStatePriority(b.level_state);
    if (pa !== pb) return pa - pb;
    return Number(a.level_percentage ?? 0) - Number(b.level_percentage ?? 0);
  });
}

export function sortMaintenanceByRisk(rows: any[]): any[] {
  return [...rows].sort((a, b) => {
    const pa = pumpRiskPriority(a.risk_level);
    const pb = pumpRiskPriority(b.risk_level);
    if (pa !== pb) return pa - pb;
    return Number(b.risk_score ?? 0) - Number(a.risk_score ?? 0);
  });
}

/** Canonical grid order — never sort by severity for layout. */
export const FIXED_TANK_IDS = ["T001", "T002", "T003", "T004"] as const;

/** Canonical equipment order for Dashboard / Details. */
export const FIXED_EQUIPMENT_IDS = ["P001", "P002", "P003", "C001"] as const;

export function getFixedOrderMaintenance(data: any): any[] {
  const rows = data?.multi_maintenance || [];
  const byId = new Map(rows.map((m: any) => [String(m.pump_id || ""), m]));
  return FIXED_EQUIPMENT_IDS.map((id) => {
    const row = byId.get(id);
    if (row) return row;
    return {
      pump_id: id,
      tank_id: FALLBACK_PUMP_TANK_MAP[id],
      risk_level: "LOW",
      risk_score: 0,
      vibration_mm_s: null,
      temperature_celsius: null,
      signals: [],
    };
  });
}

export function getPumpInsight(data: any, pumpId: string): any | null {
  const pid = String(pumpId || "");
  return (
    (data?.multi_pump_insights || []).find(
      (p: any) => String(p.pump_id) === pid
    ) || null
  );
}

export function getFixedOrderTankInsights(data: any): any[] {
  const insights = data?.multi_tank_insights || [];
  const byId = new Map(
    insights.map((t: any) => [String(t.tank_id || ""), t])
  );
  return FIXED_TANK_IDS.map((id) => {
    const row = byId.get(id);
    if (row) return row;
    return {
      tank_id: id,
      level_percentage: 0,
      level_state: "NO_DATA",
      type: undefined,
    };
  });
}

/** Fixed T001–T004 positions for Dashboard / Details grids. */
export function getSortedTankInsights(data: any): any[] {
  return getFixedOrderTankInsights(data);
}

export function tankSlotIndex(tankId: string): number {
  const idx = FIXED_TANK_IDS.indexOf(tankId as (typeof FIXED_TANK_IDS)[number]);
  return idx >= 0 ? idx : 0;
}

export function getLinkedPumpForTank(data: any, tankId: string): any | null {
  const tid = String(tankId);
  const maint = (data?.multi_maintenance || []).find(
    (m: any) => String(m.tank_id) === tid
  );
  if (maint) return maint;
  const map = getPumpTankMap(data);
  const pumpId = Object.keys(map).find((pid) => map[pid] === tid);
  if (!pumpId) return null;
  return (
    (data?.multi_maintenance || []).find(
      (m: any) => String(m.pump_id) === pumpId
    ) ||
    (data?.multi_pump_insights || []).find(
      (p: any) => String(p.pump_id) === pumpId
    ) ||
    null
  );
}

export function generateOperationalSummary(data: any): string {
  const tanks = data?.multi_tank_insights || [];
  const maint = data?.multi_maintenance || [];
  const attentionTanks = tanks.filter((t: any) => {
    const s = String(t.level_state || "").toUpperCase();
    return s === "LOW" || s === "CRITICAL";
  });
  const attentionPumps = maint.filter((m: any) => {
    const r = String(m.risk_level || "").toUpperCase();
    return r === "HIGH" || r === "CRITICAL";
  });

  if (!attentionTanks.length && !attentionPumps.length) {
    return "All storage units and equipment operating within expected limits.";
  }

  const parts: string[] = [];
  if (attentionTanks.length) {
    parts.push(
      `${attentionTanks.length} storage unit${attentionTanks.length === 1 ? "" : "s"} require attention.`
    );
    const worst = sortTanksByPriority(attentionTanks)[0];
    const label = tankTypeLabel(worst?.type);
    const state = String(worst?.level_state || "").toUpperCase();
    parts.push(
      `${label} (${worst?.tank_id}) is ${state} at ${Number(worst?.level_percentage ?? 0).toFixed(1)}%.`
    );
  }
  if (attentionPumps.length) {
    const worstPump = sortMaintenanceByRisk(attentionPumps)[0];
    parts.push(
      `Equipment ${worstPump?.pump_id} on tank ${worstPump?.tank_id || "—"} shows ${String(worstPump?.risk_level || "elevated").toUpperCase()} maintenance risk.`
    );
  }
  return parts.join(" ");
}

/** Business-friendly phrasing for executive-facing screens. */
export function toExecutiveText(value: string): string {
  return String(value || "")
    .replace(/Water level/gi, "Inventory level")
    .replace(/water level/gi, "inventory level")
    .replace(/Tank/gi, "Storage")
    .replace(/tank/gi, "storage")
    .replace(/Pump/gi, "Equipment")
    .replace(/pump/gi, "equipment")
    .replace(/schedule tanker refill/gi, "Schedule material resupply")
    .replace(/Emergency refill/gi, "Emergency resupply")
    .replace(/schedule refill/gi, "schedule resupply")
    .replace(/service outages/gi, "supply disruptions")
    .replace(/outages/gi, "supply disruptions")
    .replace(/outage/gi, "supply disruption");
}

export function formatEquipmentAssetName(pumpId: string): string {
  const pid = String(pumpId || "");
  return pid.toUpperCase().startsWith("C") ? `Compressor ${pid}` : `Pump ${pid}`;
}

export function getLinkedMaintenanceForTank(data: any, tankId: string): any | null {
  const tid = String(tankId);
  return (
    (data?.multi_maintenance || []).find(
      (m: any) => String(m.tank_id) === tid
    ) || null
  );
}

export function formatExecutiveTankLevel(tank: any): string {
  const pct = Number(tank?.level_percentage ?? 0);
  const state = String(tank?.level_state || "NORMAL").toUpperCase();
  if (state === "CRITICAL") {
    return `Critically low — ${pct.toFixed(0)}% of target capacity`;
  }
  if (state === "LOW") {
    return `Below target level — ${pct.toFixed(0)}% of operating range`;
  }
  if (state === "NO_DATA") {
    return "Awaiting telemetry";
  }
  return `Within target range — ${pct.toFixed(0)}%`;
}

export function formatExecutiveForecastLine(
  forecast: any,
  tankType?: string
): string {
  if (!forecast) return "Forecast not yet available for this unit.";
  const label = tankTypeLabel(tankType);
  const demand = String(forecast.demand_level || "LOW").toUpperCase();
  const trend = String(forecast.trend || "stable").toLowerCase();
  const predicted = forecast.predicted_level;
  const parts: string[] = [];

  if (demand === "CRITICAL" || demand === "HIGH") {
    parts.push(`Elevated ${label.toLowerCase()} demand expected over the next 24 hours`);
  } else if (demand === "MEDIUM") {
    parts.push(`Moderate ${label.toLowerCase()} consumption expected over the next 24 hours`);
  } else {
    parts.push(`Stable ${label.toLowerCase()} consumption expected over the next 24 hours`);
  }

  if (predicted != null && !Number.isNaN(Number(predicted))) {
    parts.push(`projected level ${Number(predicted).toFixed(0)}%`);
  }
  if (trend === "declining") {
    parts.push("inventory trend declining");
  }

  return parts.join(", ") + ".";
}

export function formatExecutiveRiskLabel(risk: string): string {
  const r = String(risk || "LOW").toUpperCase();
  if (r === "CRITICAL") return "Critical — immediate inspection advised";
  if (r === "HIGH") return "Elevated — inspection recommended";
  if (r === "MEDIUM") return "Moderate — monitor during next shift";
  return "Normal — operating within expected limits";
}

export type ExecutiveSiteSummary = {
  statusLabel: string;
  statusTone: "good" | "warn" | "critical";
  bullets: string[];
};

export function buildExecutiveSiteSummary(data: any): ExecutiveSiteSummary {
  const tanks: any[] = data?.multi_tank_insights || [];
  const forecasts: any[] = data?.multi_forecasts || [];
  const maint: any[] = data?.multi_maintenance || [];
  const aiSummary = toExecutiveText(String(data?.ai_summary || "").trim());

  const bullets: string[] = [];
  const seen = new Set<string>();

  for (const tank of sortTanksByPriority(tanks)) {
    const state = String(tank.level_state || "").toUpperCase();
    if (state !== "LOW" && state !== "CRITICAL") continue;
    const label = tankTypeLabel(tank.type);
    const line =
      state === "CRITICAL"
        ? `${label} reserve critically below target level.`
        : `${label} reserve below target level.`;
    if (!seen.has(line)) {
      seen.add(line);
      bullets.push(line);
    }
  }

  for (const fc of forecasts) {
    const demand = String(fc.demand_level || "").toUpperCase();
    if (demand !== "HIGH" && demand !== "CRITICAL") continue;
    const tank = tanks.find((t) => String(t.tank_id) === String(fc.tank_id));
    if (!tank) continue;
    const state = String(tank.level_state || "").toUpperCase();
    if (state === "LOW" || state === "CRITICAL") continue;
    const label = tankTypeLabel(tank.type);
    const line = `${label} demand forecast elevated for the next production window.`;
    if (!seen.has(line)) {
      seen.add(line);
      bullets.push(line);
    }
  }

  for (const pm of sortMaintenanceByRisk(maint)) {
    const risk = String(pm.risk_level || "").toUpperCase();
    if (risk !== "HIGH" && risk !== "CRITICAL") continue;
    const name = formatEquipmentAssetName(String(pm.pump_id || ""));
    const line = `Equipment inspection recommended for ${name}.`;
    if (!seen.has(line)) {
      seen.add(line);
      bullets.push(line);
    }
  }

  const hasCriticalTank = tanks.some(
    (t) => String(t.level_state || "").toUpperCase() === "CRITICAL"
  );
  const hasCriticalEquip = maint.some(
    (m) => String(m.risk_level || "").toUpperCase() === "CRITICAL"
  );
  const needsAttention =
    bullets.length > 0 ||
    tanks.some((t) => {
      const s = String(t.level_state || "").toUpperCase();
      return s === "LOW" || s === "CRITICAL";
    }) ||
    maint.some((m) => {
      const r = String(m.risk_level || "").toUpperCase();
      return r === "HIGH" || r === "CRITICAL";
    });

  if (needsAttention) {
    const aiLower = aiSummary.toLowerCase();
    if (
      aiLower.includes("task") ||
      aiLower.includes("generated") ||
      aiLower.includes("dispatched") ||
      aiLower.includes("prioritized") ||
      aiLower.includes("inspection")
    ) {
      bullets.push("Automated response tasks have been generated.");
    } else if (
      maint.some((m) =>
        ["HIGH", "CRITICAL"].includes(String(m.risk_level || "").toUpperCase())
      )
    ) {
      bullets.push("Maintenance response workflow has been initiated.");
    } else {
      bullets.push("Resupply planning is recommended for affected inventories.");
    }
  }

  if (!bullets.length && aiSummary) {
    return {
      statusLabel: "Operating Normally",
      statusTone: "good",
      bullets: [aiSummary],
    };
  }

  if (!bullets.length) {
    return {
      statusLabel: "Operating Normally",
      statusTone: "good",
      bullets: ["All storage inventories and equipment are within expected operating limits."],
    };
  }

  const statusLabel =
    hasCriticalTank || hasCriticalEquip
      ? "Critical Action Needed"
      : "Attention Required";

  return {
    statusLabel,
    statusTone: hasCriticalTank || hasCriticalEquip ? "critical" : "warn",
    bullets,
  };
}

export type TimelineEvent = {
  id: string;
  kind: "alert" | "task" | "workflow";
  icon: string;
  title: string;
  message: string;
  timestamp: string;
  assetId?: string;
  assetType?: string;
  severity?: string;
  synthesized?: boolean;
};

function _snapshotTime(data: any): string {
  return (
    data?.timestamp ||
    data?.system_state?.timestamp ||
    new Date().toISOString()
  );
}

function _taskAssetType(task: any): string {
  const at = String(task?.asset_type || "").toLowerCase();
  if (at.includes("pump") || String(task?.asset_id || "").match(/^[PC]/i)) {
    return "PUMP";
  }
  return "TANK";
}

function _workflowStepsForTask(task: any, baseTime: string): TimelineEvent[] {
  const assetId = String(task?.asset_id || "");
  const assetType = _taskAssetType(task);
  const title = String(task?.title || "Task");
  const isTank =
    assetType === "TANK" ||
    title.toLowerCase().includes("supply") ||
    title.toLowerCase().includes("refill") ||
    title.toLowerCase().includes("resupply");
  const created = task?.created_at || baseTime;
  const t0 = new Date(created).getTime();

  const steps: Array<{ offset: number; icon: string; label: string }> = isTank
    ? [
        { offset: 1, icon: "clipboard-outline", label: "Refill task generated" },
        { offset: 2, icon: "car-outline", label: "Resupply initiated" },
        { offset: 3, icon: "checkmark-circle-outline", label: "Refill completed" },
      ]
    : [
        { offset: 1, icon: "clipboard-outline", label: "Inspection task generated" },
        { offset: 2, icon: "construct-outline", label: "Maintenance initiated" },
        { offset: 3, icon: "checkmark-circle-outline", label: "Inspection completed" },
      ];

  return steps.map((step, idx) => ({
    id: `wf-${task?.task_id || assetId}-${idx}`,
    kind: "workflow" as const,
    icon: step.icon,
    title: step.label,
    message: `${title}${assetId ? ` · ${assetId}` : ""}`,
    timestamp: new Date(t0 + step.offset * 1000).toISOString(),
    assetId: assetId || undefined,
    assetType,
    severity: String(task?.priority || "MEDIUM").toUpperCase(),
    synthesized: true,
  }));
}

/** Operational timeline from backend alerts + tasks only. */
export function buildOperationalTimeline(data: any): TimelineEvent[] {
  const baseTime = _snapshotTime(data);
  const events: TimelineEvent[] = [];

  for (const [idx, alert] of (data?.alerts || []).entries()) {
    const asset = String(alert?.asset || "SYSTEM").toUpperCase();
    const alertType = String(alert?.type || "WARNING").toUpperCase();
    const details = alert?.details || {};
    const assetId =
      details?.tank_id ||
      details?.pump_id ||
      (asset === "TANK" ? data?.tank_status?.tank_id : data?.pump_status?.pump_id);
    events.push({
      id: `alert-${idx}-${asset}-${alertType}`,
      kind: "alert",
      icon: alertType === "CRITICAL" ? "warning" : "alert-circle-outline",
      title: `${asset} ${alertType}`,
      message: String(alert?.message || ""),
      timestamp: baseTime,
      assetId: assetId ? String(assetId) : undefined,
      assetType: asset,
      severity: alertType,
    });
  }

  const tasks = [...(data?.created_tasks || []), ...(data?.tasks || [])];
  const seenTask = new Set<string>();
  for (const task of tasks) {
    const key = String(task?.task_id || task?.title || "");
    if (!key || seenTask.has(key)) continue;
    seenTask.add(key);
    events.push({
      id: `task-${task?.task_id || key}`,
      kind: "task",
      icon: "document-text-outline",
      title: String(task?.title || "Task created"),
      message: String(task?.description || ""),
      timestamp: task?.created_at || baseTime,
      assetId: task?.asset_id ? String(task.asset_id) : undefined,
      assetType: _taskAssetType(task),
      severity: String(task?.priority || "MEDIUM").toUpperCase(),
    });
    events.push(..._workflowStepsForTask(task, task?.created_at || baseTime));
  }

  return events.sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
  );
}

export function getViewModeLabel(viewMode: "latest" | "worst"): "Live" | "Scenario" {
  return viewMode === "worst" ? "Scenario" : "Live";
}

export function summarizeStorageStates(tanks: any[]): string {
  let normal = 0;
  let low = 0;
  let critical = 0;
  for (const t of tanks) {
    const s = String(t.level_state || "").toUpperCase();
    if (s === "CRITICAL") critical += 1;
    else if (s === "LOW") low += 1;
    else normal += 1;
  }
  const parts: string[] = [];
  if (normal) parts.push(`${normal} NORMAL`);
  if (low) parts.push(`${low} LOW`);
  if (critical) parts.push(`${critical} CRITICAL`);
  return parts.length ? parts.join(" · ") : "Awaiting telemetry";
}

export function countAlertSeverity(data: any): {
  critical: number;
  high: number;
  total: number;
} {
  const keys = collectPredictiveAlertKeys(data);
  let critical = 0;
  let high = 0;
  for (const k of keys) {
    if (k.includes("CRITICAL")) critical += 1;
    else high += 1;
  }
  const notifs = (data?.notifications || []).filter((n: any) => !n?.read).length;
  return {
    critical,
    high,
    total: Math.max(keys.length, notifs),
  };
}

export function formatPredictiveTankAlert(
  tankId: string,
  type: string | undefined,
  level: number,
  levelState: string,
  demandLevel?: string
): { title: string; body: string } {
  const label = tankTypeLabel(type);
  const state = String(levelState || "").toUpperCase();
  const demand = demandLevel ? ` Next 24h demand: ${demandLevel}.` : "";
  if (state === "CRITICAL") {
    return {
      title: `Storage alert — ${tankId}`,
      body: `${label} unit ${tankId} is at ${level.toFixed(1)}% (critical band, below 20%).${demand} Predictive model recommends emergency resupply before the next production window.`,
    };
  }
  if (state === "LOW") {
    return {
      title: `Storage alert — ${tankId}`,
      body: `${label} unit ${tankId} is at ${level.toFixed(1)}% (low band, below 50% normal operating range).${demand} Schedule resupply within 12 hours to restore safe header margin.`,
    };
  }
  return {
    title: `Storage OK — ${tankId}`,
    body: `${label} unit ${tankId} at ${level.toFixed(1)}% — within normal operating range (above 50%).${demand}`,
  };
}

export function formatPredictivePumpAlert(
  pumpId: string,
  tankId: string,
  riskLevel: string,
  technicianName?: string
): { title: string; body: string } {
  const tech = technicianName || "Field technician";
  const assetName = String(pumpId || "").toUpperCase().startsWith("C")
    ? "Compressor"
    : "Pump";
  return {
    title: `Equipment alert — ${pumpId}`,
    body: `${assetName} ${pumpId} on storage ${tankId} shows ${riskLevel} predictive maintenance risk. ${tech} has been dispatched for inspection and continuity checks.`,
  };
}

export function getWorstEquipmentSummary(data: any): string {
  return formatEquipmentStatusStrip(data);
}

/** Short status line for the header strip — counts, not a wall of pump IDs. */
export function formatEquipmentStatusStrip(data: any): string {
  const pumps = data?.multi_pump_insights ?? [];
  const maint = data?.multi_maintenance ?? [];
  if (!pumps.length) return "Equipment —";

  let running = 0;
  let alerts = 0;
  for (const p of pumps) {
    const pid = String(p.pump_id || "");
    const live = String(p.status || "running").toLowerCase();
    const risk = String(
      maint.find((m: any) => String(m.pump_id) === pid)?.risk_level || "LOW"
    ).toUpperCase();
    if (live === "running" && (risk === "LOW" || risk === "MEDIUM")) {
      running += 1;
    } else {
      alerts += 1;
    }
  }

  if (alerts === 0) {
    return `${running} pump${running === 1 ? "" : "s"} on · all normal`;
  }
  if (running === 0) {
    return `${alerts} unit${alerts === 1 ? "" : "s"} need attention`;
  }
  return `${running} on · ${alerts} check`;
}

export function formatPumpRowSummary(pump: any, maint: any): string {
  const pid = String(pump?.pump_id || "");
  const live = String(pump?.status || "running").toLowerCase();
  const risk = String(maint?.risk_level || "LOW").toUpperCase();
  if (live === "running" && (risk === "LOW" || risk === "MEDIUM")) {
    return `${pid} · On · Normal`;
  }
  if (risk === "CRITICAL" || live === "critical") {
    return `${pid} · Alert · Inspect`;
  }
  if (risk === "HIGH" || live === "warning") {
    return `${pid} · On · Watch`;
  }
  return `${pid} · ${live === "running" ? "On" : live} · ${risk}`;
}

export type PriorityAlert = {
  kind: "equipment" | "tank";
  severity: number;
  title: string;
  body: string;
  pushKind: "equipment_critical" | "equipment_high" | "tank_critical" | "tank_low" | "none";
  pumpId?: string;
  tankId?: string;
  level?: number;
};

function _maintForPump(data: any, pumpId: string) {
  return (data?.multi_maintenance || []).find(
    (m: any) => String(m.pump_id) === String(pumpId)
  );
}

export function collectPredictiveAlertKeys(data: any): string[] {
  const keys: string[] = [];
  const tanks = data?.multi_tank_insights ?? [];
  for (const t of tanks) {
    const state = String(t.level_state || "").toUpperCase();
    if (state === "LOW" || state === "CRITICAL") {
      keys.push(`tank|${t.tank_id}|${state}`);
    }
  }
  const maint = data?.multi_maintenance ?? [];
  for (const p of maint) {
    const risk = String(p.risk_level || "LOW").toUpperCase();
    if (risk === "HIGH" || risk === "CRITICAL") {
      keys.push(`pump|${p.pump_id}|${risk}`);
    }
  }
  const pumpInsights = data?.multi_pump_insights ?? [];
  for (const p of pumpInsights) {
    const pid = String(p.pump_id || "");
    const m = _maintForPump(data, pid);
    const live = String(p.status || "").toUpperCase();
    const vib = Number(p.vibration_mm_s ?? 0);
    const temp = Number(p.temperature_celsius ?? 0);
    const risk = String(m?.risk_level || "LOW").toUpperCase();
    if (
      live === "CRITICAL" ||
      risk === "CRITICAL" ||
      vib >= 11 ||
      temp >= 80
    ) {
      keys.push(`equip|${pid}|CRITICAL`);
    } else if (live === "HIGH" || risk === "HIGH" || vib >= 8 || temp >= 65) {
      keys.push(`equip|${pid}|HIGH`);
    }
  }
  return keys;
}

export function pickPriorityAlert(data: any): PriorityAlert | null {
  const picks: PriorityAlert[] = [];
  const tech =
    data?.technician_assignment?.technician_name || "Assigned technician";

  for (const p of data?.multi_pump_insights || []) {
    const pid = String(p.pump_id || "");
    const m = _maintForPump(data, pid);
    const tankId =
      m?.tank_id ||
      data?.system_state?.assets?.water?.pumps?.find(
        (row: any) => String(row.pump_id) === pid
      )?.tank_id ||
      "—";
    const live = String(p.status || "").toUpperCase();
    const vib = Number(p.vibration_mm_s ?? 0);
    const temp = Number(p.temperature_celsius ?? 0);
    const risk = String(m?.risk_level || "LOW").toUpperCase();
    let severity = 0;
    let pushKind: PriorityAlert["pushKind"] = "none";
    if (
      live === "CRITICAL" ||
      risk === "CRITICAL" ||
      vib >= 11 ||
      temp >= 80
    ) {
      severity = 100;
      pushKind = "equipment_critical";
    } else if (live === "HIGH" || risk === "HIGH" || vib >= 8 || temp >= 65) {
      severity = 70;
      pushKind = "equipment_high";
    }
    if (severity > 0) {
      const alert = formatPredictivePumpAlert(pid, String(tankId), risk || live, tech);
      if (live === "CRITICAL" || vib >= 11 || temp >= 80) {
        alert.title = `Critical equipment — ${pid}`;
        alert.body = `Equipment ${pid} on storage ${tankId}: live telemetry critical (vib ${vib.toFixed(1)} mm/s, temp ${temp.toFixed(1)}°C). ${tech} assigned for inspection.`;
      }
      picks.push({
        kind: "equipment",
        severity,
        title: alert.title,
        body: alert.body,
        pushKind,
        pumpId: pid,
        tankId: String(tankId),
      });
    }
  }

  for (const t of data?.multi_tank_insights || []) {
    const state = String(t.level_state || "").toUpperCase();
    const level = Number(t.level_percentage ?? 0);
    if (state === "CRITICAL") {
      const fc = (data?.multi_forecasts || []).find(
        (f: any) => String(f.tank_id) === String(t.tank_id)
      );
      const alert = formatPredictiveTankAlert(
        String(t.tank_id),
        t.type,
        level,
        state,
        fc?.demand_level
      );
      picks.push({
        kind: "tank",
        severity: 90,
        title: alert.title,
        body: alert.body,
        pushKind: "tank_critical",
        tankId: String(t.tank_id),
        level,
      });
    } else if (state === "LOW") {
      const fc = (data?.multi_forecasts || []).find(
        (f: any) => String(f.tank_id) === String(t.tank_id)
      );
      const alert = formatPredictiveTankAlert(
        String(t.tank_id),
        t.type,
        level,
        state,
        fc?.demand_level
      );
      picks.push({
        kind: "tank",
        severity: 50,
        title: alert.title,
        body: alert.body,
        pushKind: "tank_low",
        tankId: String(t.tank_id),
        level,
      });
    }
  }

  if (!picks.length) return null;
  return picks.sort((a, b) => b.severity - a.severity)[0];
}

export type CombinedAlertPopup = {
  title: string;
  body: string;
  pushes: PriorityAlert[];
};

export function diffNewAlertKeys(
  previousKeysCsv: string,
  currentKeys: string[]
): string[] {
  const prev = new Set(
    previousKeysCsv
      .split(";")
      .map((k) => k.trim())
      .filter(Boolean)
  );
  return currentKeys.filter((k) => !prev.has(k));
}

/** Build one modal with storage + equipment sections; detailed industrial copy. */
export function buildCombinedAlertPopup(
  data: any,
  opts?: { onlyKeys?: string[] }
): CombinedAlertPopup | null {
  const only = opts?.onlyKeys?.length
    ? new Set(opts.onlyKeys)
    : null;
  const tech = data?.technician_assignment?.technician_name;
  const tankLines: string[] = [];
  const equipLines: string[] = [];
  const pushes: PriorityAlert[] = [];

  for (const t of data?.multi_tank_insights || []) {
    const state = String(t.level_state || "").toUpperCase();
    if (state !== "LOW" && state !== "CRITICAL") continue;
    const key = `tank|${t.tank_id}|${state}`;
    if (only && !only.has(key)) continue;

    const level = Number(t.level_percentage ?? 0);
    const fc = (data?.multi_forecasts || []).find(
      (f: any) => String(f.tank_id) === String(t.tank_id)
    );
    const alert = formatPredictiveTankAlert(
      String(t.tank_id),
      t.type,
      level,
      state,
      fc?.demand_level
    );
    tankLines.push(`• ${alert.body}`);
    pushes.push({
      kind: "tank",
      severity: state === "CRITICAL" ? 90 : 50,
      title: alert.title,
      body: alert.body,
      pushKind: state === "CRITICAL" ? "tank_critical" : "tank_low",
      tankId: String(t.tank_id),
      level,
    });
  }

  for (const p of data?.multi_pump_insights || []) {
    const pid = String(p.pump_id || "");
    const m = _maintForPump(data, pid);
    const tankId =
      m?.tank_id ||
      getPumpTankMap(data)[pid] ||
      "—";
    const live = String(p.status || "").toUpperCase();
    const vib = Number(p.vibration_mm_s ?? 0);
    const temp = Number(p.temperature_celsius ?? 0);
    const risk = String(m?.risk_level || "LOW").toUpperCase();

    let pushKind: PriorityAlert["pushKind"] = "none";
    let band = "";
    if (
      live === "CRITICAL" ||
      risk === "CRITICAL" ||
      vib >= 11 ||
      temp >= 80
    ) {
      pushKind = "equipment_critical";
      band = "CRITICAL";
    } else if (
      live === "HIGH" ||
      risk === "HIGH" ||
      vib >= 8 ||
      temp >= 65
    ) {
      pushKind = "equipment_high";
      band = "HIGH";
    } else {
      continue;
    }

    const key = `equip|${pid}|${band}`;
    if (only && !only.has(key)) continue;

    const tech = getTechnicianForPump(data, pid) || "Assigned technician";
    const alert = formatPredictivePumpAlert(pid, String(tankId), risk || live, tech);
    if (pushKind === "equipment_critical") {
      alert.title = `Critical equipment — ${pid}`;
      alert.body = `${String(pid).startsWith("C") ? "Compressor" : "Pump"} ${pid} on storage ${tankId} is in critical band (vib ${vib.toFixed(1)} mm/s, temp ${temp.toFixed(1)}°C). ${tech} assigned for immediate field inspection and continuity actions.`;
    } else {
      alert.body = `${String(pid).startsWith("C") ? "Compressor" : "Pump"} ${pid} on storage ${tankId} is in elevated risk (${risk || live}). ${tech} assigned to inspect before escalation.`;
    }
    equipLines.push(`• ${alert.body}`);
    pushes.push({
      kind: "equipment",
      severity: band === "CRITICAL" ? 100 : 70,
      title: alert.title,
      body: alert.body,
      pushKind,
      pumpId: pid,
      tankId: String(tankId),
    });
  }

  if (!tankLines.length && !equipLines.length) return null;

  const hasCritical = pushes.some((p) => p.pushKind === "tank_critical" || p.pushKind === "equipment_critical");

  const parts: string[] = [];
  if (tankLines.length) parts.push("Storage alerts\n" + tankLines.join("\n\n"));
  if (equipLines.length) parts.push("Equipment alerts\n" + equipLines.join("\n\n"));
  const assignments = data?.technician_assignments ?? [];
  if (assignments.length) {
    parts.push(
      "Technician dispatch\n" +
        assignments
          .map((a: any) => `• ${a.technician_name || "Technician"} → ${a.pump_id || "equipment"}`)
          .join("\n")
    );
  } else if (tech) {
    parts.push(`Technician dispatch\n• ${tech}`);
  }

  return {
    title: hasCritical ? "Site alert — action required" : "Site alert — monitor closely",
    body: parts.join("\n\n"),
    pushes,
  };
}

export function getTankSnapshotRows(data: any): Array<{
  tank_id: string;
  type?: string;
  level_percentage: number;
  level_state: string;
  timestamp: string | null;
}> {
  const insights = Array.isArray(data?.multi_tank_insights)
    ? data.multi_tank_insights
    : [];
  const rawTanks = data?.system_state?.assets?.water?.tanks ?? [];
  return insights.map((t: any) => {
    const raw = rawTanks.find(
      (r: any) => String(r.tank_id) === String(t.tank_id)
    );
    return {
      tank_id: String(t.tank_id || ""),
      type: t.type,
      level_percentage: Number(t.level_percentage ?? 0),
      level_state: String(t.level_state || "—"),
      timestamp: raw?.timestamp ? String(raw.timestamp) : null,
      telemetry_age_seconds:
        raw?.telemetry_age_seconds ?? t.telemetry_age_seconds ?? null,
    };
  });
}

export type LeadershipAlertPopup = {
  title: string;
  assetId: string;
  assetType: string;
  severity: string;
  message: string;
  taskTitle?: string;
  technician?: string;
  storageLines?: string[];
  equipmentLines?: string[];
  technicianLines?: string[];
};

export type WorkflowDemoContext = {
  storageLines: string[];
  equipmentLines: string[];
  technicianLines: string[];
  primaryTechnician?: string;
};

export type WorkflowTaskInfo = {
  task_id?: string;
  title?: string;
  description?: string;
  asset_id?: string;
  asset_type?: string;
  priority?: string;
  status?: string;
};

export const WORKFLOW_STAGES = [
  { icon: "📋", label: "Task Created" },
  { icon: "🚚", label: "Dispatch Initiated" },
  { icon: "🔧", label: "In Progress" },
  { icon: "✅", label: "Completed" },
] as const;

function _snapshotTasks(data: any): any[] {
  const seen = new Set<string>();
  const out: any[] = [];
  for (const t of [...(data?.created_tasks || []), ...(data?.tasks || [])]) {
    const id = String(t?.task_id || t?.title || "");
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(t);
  }
  return out;
}

function _backendAlertKey(alert: any, idx: number): string {
  const asset = String(alert?.asset || "SYSTEM");
  const type = String(alert?.type || "WARNING");
  const msg = String(alert?.message || "").slice(0, 48);
  return `alert|${asset}|${type}|${idx}|${msg}`;
}

export function collectBackendAlertKeys(data: any): string[] {
  return (data?.alerts || []).map((a: any, idx: number) => _backendAlertKey(a, idx));
}

export function collectBackendTaskKeys(data: any): string[] {
  return _snapshotTasks(data).map((t) => `task|${String(t.task_id || t.title)}`);
}

function _toWorkflowTaskInfo(t: any): WorkflowTaskInfo {
  return {
    task_id: t.task_id,
    title: t.title,
    description: t.description,
    asset_id: t.asset_id,
    asset_type: t.asset_type,
    priority: t.priority,
    status: t.status,
  };
}

export function pickBackendTaskByKey(
  data: any,
  taskKey?: string
): WorkflowTaskInfo | null {
  const tasks = _snapshotTasks(data);
  if (!tasks.length) return null;
  if (taskKey) {
    const id = taskKey.replace(/^task\|/, "");
    const match = tasks.find((t) => String(t.task_id || t.title) === id);
    if (match) return _toWorkflowTaskInfo(match);
  }
  return pickLatestBackendTask(data);
}

export function pickLatestBackendTask(data: any): WorkflowTaskInfo | null {
  const tasks = _snapshotTasks(data);
  if (!tasks.length) return null;
  const order: Record<string, number> = {
    CRITICAL: 0,
    HIGH: 1,
    MEDIUM: 2,
    LOW: 3,
  };
  const sorted = [...tasks].sort(
    (a, b) =>
      (order[String(a.priority).toUpperCase()] ?? 9) -
      (order[String(b.priority).toUpperCase()] ?? 9)
  );
  return _toWorkflowTaskInfo(sorted[0]);
}

function _technicianForAsset(data: any, assetId?: string, isPump?: boolean): string | undefined {
  if (assetId && isPump) {
    const t = getTechnicianForPump(data, assetId);
    if (t) return t;
  }
  const assignments = data?.technician_assignments || [];
  const match = assignments.find(
    (a: any) => !assetId || String(a.pump_id) === String(assetId)
  );
  if (match?.technician_name) return String(match.technician_name);
  const site = data?.technician_assignment;
  if (site?.technician_name) return String(site.technician_name);
  return undefined;
}

function _taskForAsset(data: any, assetId?: string): string | undefined {
  if (!assetId) return undefined;
  const tasks = _snapshotTasks(data);
  const match = tasks.find((t) => String(t.asset_id) === String(assetId));
  return match?.title ? String(match.title) : undefined;
}

function _storageAlertLines(data: any): string[] {
  const tanks = getFixedOrderTankInsights(data);
  return tanks
    .filter((t) => {
      const s = String(t.level_state || "").toUpperCase();
      return s === "LOW" || s === "CRITICAL";
    })
    .map((t) => {
      const label = tankTypeLabel(t.type);
      const pct = Number(t.level_percentage ?? 0).toFixed(0);
      const state = String(t.level_state || "").toUpperCase();
      const action =
        state === "CRITICAL"
          ? "Emergency resupply required"
          : "Please schedule refill";
      return `${label} (${t.tank_id}) at ${pct}% — ${action}.`;
    });
}

function _equipmentAlertLines(data: any): string[] {
  return getFixedOrderMaintenance(data)
    .filter((m) => {
      const r = String(m.risk_level || "").toUpperCase();
      return r === "HIGH" || r === "CRITICAL";
    })
    .map((m) => {
      const pid = String(m.pump_id || "");
      const tech =
        getTechnicianForPump(data, pid) ||
        data?.technician_assignment?.technician_name;
      const name = formatEquipmentAssetName(pid);
      const tankId = m.tank_id || FALLBACK_PUMP_TANK_MAP[pid] || "—";
      const techNote = tech ? ` ${tech} has been assigned.` : "";
      return `${name} serving ${tankId} needs inspection — elevated maintenance risk.${techNote}`;
    });
}

function _technicianAssignmentLines(data: any): string[] {
  const lines: string[] = [];
  const seen = new Set<string>();
  for (const a of data?.technician_assignments || []) {
    const name = String(a?.technician_name || "").trim();
    const asset = String(a?.pump_id || a?.asset_id || "").trim();
    if (!name) continue;
    const key = `${name}|${asset}`;
    if (seen.has(key)) continue;
    seen.add(key);
    lines.push(
      asset
        ? `${name} → ${formatEquipmentAssetName(asset)}`
        : name
    );
  }
  return lines;
}

/** Shared snapshot context for workflow demo popup. */
export function buildWorkflowDemoContext(
  data: any,
  task?: WorkflowTaskInfo | null
): WorkflowDemoContext {
  const storageLines = _storageAlertLines(data);
  const equipmentLines = _equipmentAlertLines(data);
  const technicianLines = _technicianAssignmentLines(data);
  const assigned = task ? findAssignedTechnicianForTask(data, task) : undefined;
  const primaryTechnician = assigned;
  return {
    storageLines,
    equipmentLines,
    technicianLines,
    primaryTechnician: primaryTechnician
      ? String(primaryTechnician)
      : undefined,
  };
}

/** Leadership alert popup — same priority logic as dashboard (insights + maintenance). */
export function buildLeadershipAlertPopup(data: any): LeadershipAlertPopup | null {
  const priority = pickPriorityAlert(data);
  const storageLines = _storageAlertLines(data);
  const equipmentLines = _equipmentAlertLines(data);
  const technicianLines = _technicianAssignmentLines(data);

  if (!priority && !storageLines.length && !equipmentLines.length) {
    return null;
  }

  const isTank = priority?.kind === "tank";
  const assetId = String(
    priority?.tankId || priority?.pumpId || storageLines.length
      ? getFixedOrderTankInsights(data).find((t) => {
          const s = String(t.level_state || "").toUpperCase();
          return s === "LOW" || s === "CRITICAL";
        })?.tank_id
      : getFixedOrderMaintenance(data).find((m) => {
          const r = String(m.risk_level || "").toUpperCase();
          return r === "HIGH" || r === "CRITICAL";
        })?.pump_id || "—"
  );
  const activeTasks = getActiveTasksSnapshot(data);
  const activeTaskForAsset =
    assetId !== "—"
      ? activeTasks.find((t) => String(t?.asset_id) === String(assetId))
      : null;
  const taskTitle = activeTaskForAsset?.title
    ? String(activeTaskForAsset.title)
    : undefined;
  const technician =
    getTechnicianForAsset(data, assetId !== "—" ? assetId : undefined) ||
    (activeTaskForAsset
      ? findAssignedTechnicianForTask(data, activeTaskForAsset)
      : undefined);

  const title =
    equipmentLines.length && !storageLines.length
      ? "⚠ Equipment Risk"
      : storageLines.length
      ? "⚠ Tank Low"
      : "⚠ Site Alert";

  return {
    title,
    assetId,
    assetType: isTank || storageLines.length ? "Storage" : "Equipment",
    severity:
      priority?.pushKind?.includes("critical")
        ? "CRITICAL"
        : priority?.pushKind?.includes("high") || storageLines.length
        ? "HIGH"
        : "WARNING",
    message: priority?.body || storageLines[0] || equipmentLines[0] || "",
    taskTitle,
    technician: technician ? String(technician) : undefined,
    storageLines,
    equipmentLines,
    technicianLines,
  };
}

/** Task aligned to the same priority asset shown on the dashboard. */
export function pickTaskForPriorityAlert(data: any): WorkflowTaskInfo | null {
  const priority = pickPriorityAlert(data);
  const tasks = _snapshotTasks(data);
  if (!tasks.length) return null;

  if (priority?.pumpId) {
    const match = tasks.find(
      (t) => String(t.asset_id) === String(priority.pumpId)
    );
    if (match) return _toWorkflowTaskInfo(match);
  }
  if (priority?.tankId) {
    const match = tasks.find(
      (t) => String(t.asset_id) === String(priority.tankId)
    );
    if (match) return _toWorkflowTaskInfo(match);
  }
  return pickLatestBackendTask(data);
}

export async function getForecast() {
  const res = await fetch(`${API_BASE_URL}/forecast/BLD_001`);
  return res.json();
}

export async function getTasks(limit = 5) {
  const res = await fetch(
    `${API_BASE_URL}/tasks?building_id=BLD_001&limit=${limit}`
  );
  if (!res.ok) {
    throw new Error(`getTasks failed: ${res.status}`);
  }
  return res.json();
}

export async function getTasksHistory(limit = 100) {
  return getTasks(limit);
}
