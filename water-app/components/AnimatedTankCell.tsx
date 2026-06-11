import React, { useEffect, useRef } from "react";
import {
  View,
  Text,
  StyleSheet,
  Animated,
  TouchableOpacity,
  Easing,
  useWindowDimensions,
} from "react-native";

type TankInsight = {
  tank_id?: string;
  type?: string;
  level_percentage?: number;
  level_state?: string;
};

export type TankVariant = "grid" | "mini" | "hero";

type Props = {
  tank: TankInsight;
  variant?: TankVariant;
  isPrimary: boolean;
  tankIndex: number;
  onPress?: () => void;
  readonly?: boolean;
};

const waterColor = (levelState: string) => {
  const s = String(levelState || "").toUpperCase();
  if (s === "CRITICAL") return "#dc2626";
  if (s === "LOW") return "#f97316";
  return "#2563eb";
};

const statusColor = (levelState: string) => {
  const s = String(levelState || "").toUpperCase();
  if (s === "CRITICAL") return "#ef4444";
  if (s === "LOW") return "#f59e0b";
  return "#22c55e";
};

const sizeForVariant = (variant: TankVariant, screenW: number) => {
  if (variant === "hero") {
    const w = Math.min(148, Math.floor(screenW * 0.4));
    return { w, h: Math.floor(w * (260 / 140)), pct: 26, status: 17, label: 14 };
  }
  if (variant === "mini") {
    const w = 50;
    return { w, h: Math.floor(w * (260 / 140)), pct: 11, status: 9, label: 10 };
  }
  const w = Math.min(118, Math.floor(screenW * 0.245));
  return { w, h: Math.floor(w * (260 / 140)), pct: 18, status: 12, label: 12 };
};

export default function AnimatedTankCell({
  tank,
  variant = "grid",
  isPrimary,
  tankIndex,
  onPress,
  readonly = false,
}: Props) {
  const { width: screenW } = useWindowDimensions();
  const { w: tankW, h: tankH, pct: pctSize, status: statusSize, label: labelSize } =
    sizeForVariant(variant, screenW);
  const radius = Math.round(tankW * (30 / 140));

  const tid = String(tank.tank_id || "");
  const pct = Number(tank.level_percentage ?? 0);
  const levelState = String(tank.level_state || "NORMAL").toUpperCase();
  const fill = Math.max(4, Math.min(100, pct));

  const fillAnim = useRef(new Animated.Value(fill)).current;
  const waveAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.spring(fillAnim, {
      toValue: fill,
      friction: 10,
      tension: 40,
      useNativeDriver: false,
    }).start();
  }, [fill, fillAnim]);

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(waveAnim, {
          toValue: variant === "hero" ? 8 : 6,
          duration: 1400 + tankIndex * 120,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(waveAnim, {
          toValue: 0,
          duration: 1400 + tankIndex * 120,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [tankIndex, waveAnim, variant]);

  const fillHeightPx = fillAnim.interpolate({
    inputRange: [0, 100],
    outputRange: [0, tankH],
  });

  const glow =
    levelState === "CRITICAL" || levelState === "LOW" ? styles.glowLow : undefined;
  const displayStatus = levelState === "NO_DATA" ? "—" : levelState || "NORMAL";

  const showPrimary = isPrimary && variant !== "mini";
  const cellStyle = [
    variant === "grid" && styles.cellGrid,
    variant === "mini" && styles.cellMini,
    variant === "hero" && styles.cellHero,
  ];

  const content = (
    <>
      {variant !== "mini" ? (
        <Text style={[styles.label, { fontSize: labelSize }]}>{tid}</Text>
      ) : (
        <Text style={[styles.labelMini, { fontSize: labelSize }]}>{tid}</Text>
      )}
      {showPrimary ? <Text style={styles.primary}>Primary</Text> : null}

      <View
        style={[
          styles.tank,
          glow,
          {
            width: tankW,
            height: tankH,
            borderRadius: radius,
            borderWidth: variant === "hero" ? 3.5 : 3,
          },
          isPrimary && styles.tankPrimary,
          levelState === "CRITICAL" && styles.tankBorderCritical,
          levelState === "LOW" && styles.tankBorderLow,
        ]}
      >
        <Animated.View
          style={[styles.waterWaveWrap, { transform: [{ translateY: waveAnim }] }]}
        >
          <Animated.View
            style={[
              styles.water,
              {
                height: fillHeightPx,
                backgroundColor: waterColor(levelState),
              },
            ]}
          />
        </Animated.View>
        <View style={styles.tankText}>
          <Text style={[styles.percent, { fontSize: pctSize }]}>
            {pct.toFixed(1)}%
          </Text>
          <Text
            style={[
              styles.status,
              { fontSize: statusSize, color: statusColor(levelState) },
            ]}
          >
            {displayStatus}
          </Text>
        </View>
      </View>
    </>
  );

  if (readonly || variant === "hero") {
    return <View style={cellStyle}>{content}</View>;
  }

  return (
    <TouchableOpacity
      activeOpacity={0.9}
      style={cellStyle}
      onPress={onPress}
    >
      {content}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  cellGrid: {
    width: "100%",
    alignItems: "center",
    backgroundColor: "transparent",
    paddingVertical: 0,
  },
  cellMini: {
    alignItems: "center",
    backgroundColor: "transparent",
    paddingVertical: 2,
    marginHorizontal: 2,
  },
  cellHero: {
    alignItems: "center",
    backgroundColor: "transparent",
  },
  label: {
    fontWeight: "700",
    color: "#ffffff",
    marginBottom: 4,
    letterSpacing: 0.5,
  },
  labelMini: {
    fontWeight: "700",
    color: "#ffffff",
    marginBottom: 2,
    letterSpacing: 0.3,
  },
  primary: {
    fontSize: 9,
    color: "rgba(255,255,255,0.9)",
    marginBottom: 4,
    fontWeight: "600",
  },
  tank: {
    borderColor: "#ffffff",
    overflow: "hidden",
    justifyContent: "flex-end",
    backgroundColor: "#e5e7eb",
  },
  tankPrimary: {
    borderColor: "#ffffff",
  },
  tankBorderCritical: {
    borderColor: "#ef4444",
  },
  tankBorderLow: {
    borderColor: "#f59e0b",
  },
  glowLow: {
    shadowColor: "#ef4444",
    shadowRadius: 14,
    shadowOpacity: 0.85,
    elevation: 8,
  },
  waterWaveWrap: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    width: "100%",
    alignItems: "stretch",
  },
  water: {
    width: "100%",
    borderTopLeftRadius: 4,
    borderTopRightRadius: 4,
  },
  tankText: {
    position: "absolute",
    alignSelf: "center",
    top: "38%",
    alignItems: "center",
    zIndex: 2,
  },
  percent: {
    fontWeight: "bold",
    textAlign: "center",
    color: "#0f172a",
  },
  status: {
    fontWeight: "bold",
    textAlign: "center",
    marginTop: 2,
  },
});
