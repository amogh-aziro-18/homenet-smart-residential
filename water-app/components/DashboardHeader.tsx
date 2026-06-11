import React from "react";
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Image,
  ImageSourcePropType,
  Platform,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";

type SiteLive = {
  status?: string;
  message?: string;
  max_age_seconds?: number | null;
};

type Props = {
  notifCount: number;
  lastFetchedAt?: number;
  siteLiveStatus?: SiteLive | null;
  onNotificationsPress: () => void;
};

function formatAgo(ms: number): string {
  if (!ms) return "";
  const sec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (sec < 60) return `${sec}s ago`;
  return `${Math.floor(sec / 60)}m ago`;
}

let logoSource: ImageSourcePropType | null = null;
try {
  logoSource = require("../assets/images/pharmanet-logo.png");
} catch {
  logoSource = null;
}

export default function DashboardHeader({
  notifCount,
  lastFetchedAt = 0,
  siteLiveStatus,
  onNotificationsPress,
}: Props) {
  const isLive = siteLiveStatus?.status === "ok";
  const isStale = siteLiveStatus?.status === "stale";

  return (
    <View style={styles.wrap}>
      <LinearGradient
        colors={["rgba(255,255,255,0.12)", "rgba(255,255,255,0)"]}
        style={styles.headerBand}
      >
        <View style={styles.logoBtn}>
          {logoSource ? (
            <Image
              source={logoSource}
              style={styles.logoImage}
              resizeMode="contain"
            />
          ) : (
            <Ionicons name="medical" size={34} color="#ffffff" />
          )}
        </View>

        <TouchableOpacity onPress={onNotificationsPress} style={styles.notifBtn}>
          <Ionicons name="notifications-outline" size={26} color="#ffffff" />
          {notifCount > 0 && (
            <View style={styles.badge}>
              <Text style={styles.badgeText}>{notifCount}</Text>
            </View>
          )}
        </TouchableOpacity>

        <View style={styles.titleCenter}>
          <View style={styles.brandRow}>
            <Text style={styles.brandPharma}>Pharma</Text>
            <Text style={styles.brandNet}>NET</Text>
          </View>
          <View style={styles.accentLine} />
          <Text style={styles.brandTagline}>Intelligent Utility Operations</Text>

          <View style={styles.liveRow}>
            <View
              style={[
                styles.liveDot,
                isLive && styles.liveDotOk,
                isStale && styles.liveDotStale,
              ]}
            />
            <Text style={styles.liveHint}>
              BLD_001
              {isLive ? " · LIVE" : isStale ? " · STALE" : " · CONNECTING"}
              {lastFetchedAt > 0 ? ` · ${formatAgo(lastFetchedAt)}` : ""}
            </Text>
          </View>
          {isStale ? (
            <Text style={styles.staleHint}>
              {siteLiveStatus?.message || "Restart simulator"}
            </Text>
          ) : null}
        </View>
      </LinearGradient>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    width: "100%",
    marginBottom: 8,
  },
  headerBand: {
    width: "100%",
    alignItems: "center",
    justifyContent: "center",
    paddingTop: 8,
    paddingBottom: 18,
    paddingHorizontal: 56,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.2)",
  },
  logoBtn: {
    position: "absolute",
    left: 14,
    top: 6,
    width: 48,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
  },
  logoImage: {
    width: 44,
    height: 44,
  },
  notifBtn: {
    position: "absolute",
    right: 14,
    top: 8,
    padding: 6,
  },
  titleCenter: {
    alignItems: "center",
    justifyContent: "center",
  },
  brandRow: {
    flexDirection: "row",
    alignItems: "baseline",
  },
  brandPharma: {
    fontSize: 38,
    fontWeight: "200",
    fontFamily: Platform.select({
      ios: "AvenirNext-UltraLight",
      android: "sans-serif-light",
      default: "System",
    }),
    letterSpacing: 3,
    color: "#ffffff",
    textShadowColor: "rgba(2, 60, 100, 0.45)",
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 8,
  },
  brandNet: {
    fontSize: 38,
    fontWeight: "800",
    fontFamily: Platform.select({
      ios: "AvenirNext-Bold",
      android: "sans-serif-black",
      default: "System",
    }),
    letterSpacing: 6,
    color: "#ffffff",
    marginLeft: 2,
    textShadowColor: "rgba(2, 60, 100, 0.45)",
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 8,
  },
  accentLine: {
    width: 120,
    height: 3,
    borderRadius: 2,
    marginTop: 8,
    backgroundColor: "#7dd3fc",
  },
  brandTagline: {
    marginTop: 8,
    fontSize: 10,
    fontWeight: "700",
    fontFamily: Platform.select({
      ios: "AvenirNext-DemiBold",
      android: "sans-serif-medium",
      default: "System",
    }),
    letterSpacing: 3.2,
    textTransform: "uppercase",
    color: "rgba(255,255,255,0.9)",
  },
  liveRow: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 10,
    gap: 6,
  },
  liveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: "rgba(255,255,255,0.5)",
  },
  liveDotOk: {
    backgroundColor: "#4ade80",
  },
  liveDotStale: {
    backgroundColor: "#fbbf24",
  },
  liveHint: {
    fontSize: 11,
    color: "rgba(255,255,255,0.88)",
    fontWeight: "600",
  },
  staleHint: {
    marginTop: 4,
    fontSize: 11,
    color: "#fde68a",
    fontWeight: "600",
    textAlign: "center",
  },
  badge: {
    position: "absolute",
    right: -6,
    top: -6,
    backgroundColor: "#ef4444",
    borderRadius: 10,
    minWidth: 18,
    height: 18,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 4,
  },
  badgeText: {
    color: "#fff",
    fontSize: 10,
    fontWeight: "700",
  },
});
