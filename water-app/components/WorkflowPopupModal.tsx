import React, { useEffect, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TouchableOpacity,
} from "react-native";
import {
  WORKFLOW_STAGES,
  WorkflowDemoContext,
  WorkflowTaskInfo,
} from "../services/api";

type Props = {
  visible: boolean;
  task: WorkflowTaskInfo | null;
  context?: WorkflowDemoContext | null;
  onClose: () => void;
};

export default function WorkflowPopupModal({
  visible,
  task,
  context,
  onClose,
}: Props) {
  const [stageIdx, setStageIdx] = useState(0);

  useEffect(() => {
    if (!visible || !task) {
      setStageIdx(0);
      return;
    }
    setStageIdx(0);
    const timers: ReturnType<typeof setTimeout>[] = [];
    for (let i = 1; i < WORKFLOW_STAGES.length; i++) {
      timers.push(
        setTimeout(() => {
          setStageIdx(i);
        }, i * 1400)
      );
    }
    return () => timers.forEach(clearTimeout);
  }, [visible, task?.task_id, task?.title]);

  if (!task) return null;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.box}>
          <Text style={styles.header}>Operational Workflow</Text>
          <Text style={styles.vizNote}>Workflow visualization (demo)</Text>
          <Text style={styles.taskTitle}>{task.title || "Task"}</Text>
          {task.asset_id ? (
            <Text style={styles.taskMeta}>
              Asset {task.asset_id} · Priority {task.priority || "—"} · Backend:{" "}
              {String(task.status || "OPEN").toUpperCase()}
            </Text>
          ) : null}

          {context?.primaryTechnician ? (
            <Text style={styles.contextLine}>
              Assigned technician: {context.primaryTechnician}
            </Text>
          ) : null}

          {WORKFLOW_STAGES.map((stage, idx) => {
            const active = idx === stageIdx;
            const done = idx < stageIdx;
            return (
              <View
                key={stage.label}
                style={[
                  styles.stageRow,
                  active && styles.stageRowActive,
                  done && styles.stageRowDone,
                ]}
              >
                <Text style={styles.stageIcon}>{stage.icon}</Text>
                <Text
                  style={[
                    styles.stageLabel,
                    active && styles.stageLabelActive,
                    done && styles.stageLabelDone,
                  ]}
                >
                  {stage.label}
                </Text>
              </View>
            );
          })}

          <Text style={styles.opsHint}>
            {stageIdx < WORKFLOW_STAGES.length - 1
              ? "Workflow running…"
              : "See Operations below for full task details."}
          </Text>
          <TouchableOpacity
            style={styles.closeBtn}
            onPress={onClose}
            disabled={stageIdx < WORKFLOW_STAGES.length - 1}
          >
            <Text style={styles.closeBtnText}>
              {stageIdx < WORKFLOW_STAGES.length - 1 ? "Running…" : "View Operations"}
            </Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.45)",
    justifyContent: "center",
    alignItems: "center",
    padding: 24,
  },
  box: {
    backgroundColor: "#fff",
    borderRadius: 14,
    padding: 20,
    width: "100%",
    maxWidth: 400,
    borderLeftWidth: 5,
    borderLeftColor: "#0369a1",
  },
  header: {
    fontSize: 18,
    fontWeight: "800",
    color: "#0369a1",
    marginBottom: 4,
  },
  vizNote: {
    fontSize: 10,
    color: "#94a3b8",
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.5,
    marginBottom: 10,
  },
  taskTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: "#0f172a",
    marginBottom: 6,
  },
  taskMeta: {
    fontSize: 12,
    color: "#64748b",
    marginBottom: 10,
  },
  contextBlock: {
    marginBottom: 8,
  },
  techBlock: {
    backgroundColor: "#f0fdf4",
    borderRadius: 8,
    padding: 10,
    marginBottom: 10,
  },
  contextLabel: {
    fontSize: 10,
    fontWeight: "700",
    color: "#0369a1",
    textTransform: "uppercase",
    letterSpacing: 0.4,
    marginBottom: 4,
  },
  contextLine: {
    fontSize: 12,
    color: "#334155",
    lineHeight: 17,
    marginBottom: 2,
  },
  stageRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 8,
    paddingHorizontal: 8,
    borderRadius: 8,
    marginBottom: 4,
    opacity: 0.45,
  },
  stageRowActive: {
    backgroundColor: "#e0f2fe",
    opacity: 1,
  },
  stageRowDone: {
    opacity: 1,
  },
  stageIcon: {
    fontSize: 18,
  },
  stageLabel: {
    fontSize: 14,
    color: "#64748b",
    fontWeight: "600",
  },
  stageLabelActive: {
    color: "#0369a1",
    fontWeight: "800",
  },
  stageLabelDone: {
    color: "#16a34a",
  },
  opsHint: {
    fontSize: 12,
    color: "#64748b",
    marginTop: 10,
    lineHeight: 17,
  },
  closeBtn: {
    alignSelf: "flex-end",
    marginTop: 8,
    backgroundColor: "#0369a1",
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 8,
  },
  closeBtnText: {
    color: "#fff",
    fontWeight: "700",
    fontSize: 15,
  },
});
