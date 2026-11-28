import { View } from "react-native";
import { useTheme } from "../ui";
import { DOWNLOADS_BUTTON } from "./tokens";

const { ring: RING, ringStroke: STROKE, ringSteps: STEPS } = DOWNLOADS_BUTTON;
const TRACK = (RING - STROKE) / 2;
const DOTS = Array.from({ length: STEPS }, (_, step) => {
  const angle = (2 * Math.PI * step) / STEPS;
  return { left: RING / 2 + TRACK * Math.sin(angle) - STROKE / 2, top: RING / 2 - TRACK * Math.cos(angle) - STROKE / 2 };
});

export function DownloadRing({ lit, box }: { lit: number; box: number }) {
  const theme = useTheme();
  return (
    <View pointerEvents="none" style={{ position: "absolute", left: (box - RING) / 2, top: (box - RING) / 2, width: RING, height: RING }}>
      {DOTS.map((dot, step) => (
        <View
          key={step}
          style={{ position: "absolute", left: dot.left, top: dot.top, width: STROKE, height: STROKE, borderRadius: STROKE / 2, backgroundColor: step < lit ? theme.accent : theme.progressTrack }}
        />
      ))}
    </View>
  );
}
