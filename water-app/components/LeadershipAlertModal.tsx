import React from "react";
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TouchableOpacity,
} from "react-native";
import type { LeadershipAlertPopup } from "../services/api";

type Props = {
  visible: boolean;
  alert: LeadershipAlertPopup | null;
  onClose: () => void;
};

export default function LeadershipAlertModal({ visible, alert, onClose }: Props) {
  if (!alert) return null;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.box}>
          <Text style={styles.title}>{alert.title}</Text>
          {alert.message ? (
            <Text style={styles.message}>{alert.message}</Text>
          ) : null}

          {alert.storageLines && alert.storageLines.length > 0 ? (
            <View style={styles.sectionBlock}>
              <Text style={styles.sectionLabel}>Storage</Text>
              {alert.storageLines.map((line, i) => (
                <Text key={`storage-${i}`} style={styles.bullet}>
                  • {line}
                </Text>
              ))}
            </View>
          ) : null}

          {alert.equipmentLines && alert.equipmentLines.length > 0 ? (
            <View style={styles.sectionBlock}>
              <Text style={styles.sectionLabel}>Equipment</Text>
              {alert.equipmentLines.map((line, i) => (
                <Text key={`equip-${i}`} style={styles.bullet}>
                  • {line}
                </Text>
              ))}
            </View>
          ) : null}

          {alert.technicianLines && alert.technicianLines.length > 0 ? (
            <View style={styles.techBlock}>
              <Text style={styles.sectionLabel}>Technician assignments</Text>
              {alert.technicianLines.map((line, i) => (
                <Text key={`tech-${i}`} style={styles.techValue}>
                  • {line}
                </Text>
              ))}
            </View>
          ) : alert.technician ? (
            <View style={styles.techBlock}>
              <Text style={styles.sectionLabel}>Assigned technician</Text>
              <Text style={styles.techValue}>{alert.technician}</Text>
            </View>
          ) : null}

          {alert.taskTitle ? (
            <View style={styles.taskBlock}>
              <Text style={styles.sectionLabel}>Task generated</Text>
              <Text style={styles.taskValue}>{alert.taskTitle}</Text>
            </View>
          ) : null}

          <TouchableOpacity style={styles.closeBtn} onPress={onClose}>
            <Text style={styles.closeBtnText}>OK</Text>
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
    borderLeftColor: "#f59e0b",
  },
  title: {
    fontSize: 20,
    fontWeight: "800",
    color: "#0f172a",
    marginBottom: 10,
  },
  message: {
    fontSize: 14,
    color: "#475569",
    lineHeight: 21,
    marginBottom: 12,
  },
  sectionBlock: {
    marginBottom: 10,
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: "700",
    color: "#0369a1",
    textTransform: "uppercase",
    letterSpacing: 0.5,
    marginBottom: 4,
  },
  bullet: {
    fontSize: 13,
    color: "#334155",
    lineHeight: 19,
    marginBottom: 3,
  },
  taskBlock: {
    backgroundColor: "#f0f9ff",
    borderRadius: 8,
    padding: 10,
    marginBottom: 8,
  },
  techBlock: {
    backgroundColor: "#f0fdf4",
    borderRadius: 8,
    padding: 10,
    marginBottom: 12,
  },
  taskValue: {
    fontSize: 14,
    fontWeight: "700",
    color: "#0f172a",
    marginTop: 2,
  },
  techValue: {
    fontSize: 14,
    fontWeight: "700",
    color: "#0f172a",
    marginTop: 2,
    lineHeight: 20,
  },
  closeBtn: {
    alignSelf: "flex-end",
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
