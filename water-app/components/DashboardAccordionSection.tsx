import React from "react";
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  LayoutAnimation,
  Platform,
  UIManager,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

if (
  Platform.OS === "android" &&
  UIManager.setLayoutAnimationEnabledExperimental
) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

type Props = {
  id: string;
  title: string;
  icon: keyof typeof Ionicons.glyphMap;
  summary: string;
  expanded: boolean;
  onToggle: () => void;
  accentColor?: string;
  children?: React.ReactNode;
  footer?: React.ReactNode;
};

export default function DashboardAccordionSection({
  title,
  icon,
  summary,
  expanded,
  onToggle,
  accentColor = "#0ea5e9",
  children,
  footer,
}: Props) {
  const handlePress = () => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    onToggle();
  };

  return (
    <View style={styles.wrap}>
      <TouchableOpacity
        style={[styles.header, expanded && styles.headerExpanded]}
        onPress={handlePress}
        activeOpacity={0.85}
      >
        <View style={[styles.iconBox, { backgroundColor: accentColor }]}>
          <Ionicons name={icon} size={20} color="#fff" />
        </View>
        <View style={styles.headerText}>
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.summary} numberOfLines={2}>
            {summary}
          </Text>
        </View>
        <Ionicons
          name={expanded ? "chevron-up" : "chevron-down"}
          size={22}
          color="#64748b"
        />
      </TouchableOpacity>
      {expanded && children ? (
        <View style={styles.body}>{children}</View>
      ) : null}
      {expanded && footer ? <View style={styles.footer}>{footer}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    width: "92%",
    marginBottom: 10,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(255,255,255,0.96)",
    borderRadius: 14,
    paddingVertical: 14,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.8)",
    shadowColor: "#0f172a",
    shadowOpacity: 0.08,
    shadowRadius: 8,
    elevation: 3,
  },
  headerExpanded: {
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
    borderBottomWidth: 0,
  },
  iconBox: {
    width: 40,
    height: 40,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 12,
  },
  headerText: {
    flex: 1,
    minWidth: 0,
    paddingRight: 8,
  },
  title: {
    fontSize: 15,
    fontWeight: "800",
    color: "#0f172a",
    letterSpacing: 0.3,
  },
  summary: {
    fontSize: 12,
    color: "#64748b",
    marginTop: 4,
    lineHeight: 17,
  },
  body: {
    backgroundColor: "rgba(255,255,255,0.96)",
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: "rgba(255,255,255,0.8)",
    paddingHorizontal: 12,
    paddingTop: 12,
    paddingBottom: 8,
  },
  footer: {
    backgroundColor: "rgba(255,255,255,0.96)",
    borderBottomLeftRadius: 14,
    borderBottomRightRadius: 14,
    borderWidth: 1,
    borderTopWidth: 0,
    borderColor: "rgba(255,255,255,0.8)",
    paddingHorizontal: 14,
    paddingBottom: 12,
  },
});
