import { Typography } from "heroui-native";
import { memo } from "react";
import { View } from "react-native";
import { useCSSVariable } from "uniwind";
import type { TokenMeterView } from "@/features/chat/model/token-meter";

/**
 * WLTW fork: the token meter drawn around the chat composer.
 *
 * - `TokenMeterStrip` is a thin full-width line directly above the expanded composer:
 *   percent, fill bar, used/window tokens.
 * - `TokenMeterPercent` and `TokenMeterCount` fill the empty gaps beside the narrow resting
 *   composer: percent and fill bar on the left, used/window tokens on the right.
 *
 * Purely visual; the composer decides which one shows.
 */

export const TOKEN_METER_STRIP_HEIGHT = 16;
export const TOKEN_METER_STRIP_GAP = 6;
const BAR_HEIGHT = 4;

function useMeterColors(meter: TokenMeterView) {
  const [accent, warning, danger, dim, secondary] = useCSSVariable([
    "--openbot-accent",
    "--openbot-warning",
    "--openbot-danger",
    "--openbot-text-dim",
    "--openbot-text-secondary",
  ]);
  const fill =
    meter.level === "danger" ? danger : meter.level === "warning" ? warning : meter.compacting ? secondary : accent;
  return { fill: String(fill), track: String(dim), text: String(secondary) };
}

export function tokenMeterAccessibilityLabel(meter: TokenMeterView): string {
  const used = meter.countText.replace("≥", "").replace("/", " of ");
  const percent = meter.percentText.replace("≥", "").replace("—", "unknown ");
  return meter.stale
    ? `Context at least ${percent} used, at least ${used} tokens; updates when the turn ends`
    : `Context ${percent} used, ${used} tokens`;
}

const FillBar = memo(function FillBar({ meter, style }: { meter: TokenMeterView; style?: object }) {
  const colors = useMeterColors(meter);
  const share = meter.share;
  return (
    <View style={[{ height: BAR_HEIGHT, borderRadius: BAR_HEIGHT / 2, overflow: "hidden" }, style]}>
      <View
        style={{
          position: "absolute",
          top: 0,
          bottom: 0,
          left: 0,
          right: 0,
          backgroundColor: colors.track,
          opacity: 0.35,
        }}
      />
      {share !== null ? (
        <View
          style={{
            width: `${Math.max(share * 100, share > 0 ? 3 : 0)}%`,
            height: "100%",
            borderRadius: BAR_HEIGHT / 2,
            backgroundColor: colors.fill,
          }}
        />
      ) : null}
    </View>
  );
});

function MeterText({ meter, children, grow }: { meter: TokenMeterView; children: string; grow?: boolean }) {
  const colors = useMeterColors(meter);
  const warn = meter.level === "warning" || meter.level === "danger";
  return (
    <Typography
      type="body-xs"
      numberOfLines={1}
      adjustsFontSizeToFit
      minimumFontScale={0.7}
      style={{
        color: warn ? colors.fill : colors.text,
        fontSize: 11,
        lineHeight: 14,
        fontVariant: ["tabular-nums"],
        fontWeight: warn ? "600" : "500",
        flexShrink: grow ? 1 : 0,
        opacity: meter.stale ? 0.7 : 1,
      }}
    >
      {children}
    </Typography>
  );
}

export const TokenMeterStrip = memo(function TokenMeterStrip({ meter }: { meter: TokenMeterView }) {
  return (
    <View
      accessible
      accessibilityLabel={tokenMeterAccessibilityLabel(meter)}
      style={{
        height: TOKEN_METER_STRIP_HEIGHT,
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingHorizontal: 12,
      }}
    >
      <MeterText meter={meter}>{meter.percentText}</MeterText>
      <FillBar meter={meter} style={{ flex: 1 }} />
      <MeterText meter={meter}>{meter.countText}</MeterText>
    </View>
  );
});

export const TokenMeterPercent = memo(function TokenMeterPercent({ meter }: { meter: TokenMeterView }) {
  return (
    <View
      accessible
      accessibilityLabel={tokenMeterAccessibilityLabel(meter)}
      style={{ flexDirection: "row", alignItems: "center", gap: 6, width: "100%" }}
    >
      <MeterText meter={meter}>{meter.percentText}</MeterText>
      <FillBar meter={meter} style={{ flex: 1, minWidth: 14 }} />
    </View>
  );
});

export const TokenMeterCount = memo(function TokenMeterCount({ meter }: { meter: TokenMeterView }) {
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={{ alignItems: "center", width: "100%" }}
    >
      <MeterText meter={meter} grow>
        {meter.countText}
      </MeterText>
    </View>
  );
});
