import { describe, expect, it } from "vitest";
import {
  formatTokenCount,
  nextTokenMeterBaseline,
  TOKEN_METER_DASH,
  tokenMeterIsStale,
  tokenMeterLevel,
  tokenMeterReading,
  tokenMeterView,
} from "./token-meter";

describe("token meter", () => {
  it("formats counts in thousands", () => {
    expect(formatTokenCount(0)).toBe("0");
    expect(formatTokenCount(812)).toBe("812");
    expect(formatTokenCount(81_234)).toBe("81k");
    expect(formatTokenCount(1_000_000)).toBe("1000k");
    expect(formatTokenCount(null)).toBe(TOKEN_METER_DASH);
    expect(formatTokenCount(Number.NaN)).toBe(TOKEN_METER_DASH);
    expect(formatTokenCount(-5)).toBe(TOKEN_METER_DASH);
  });

  it("shows percent and count when both figures are present", () => {
    const view = tokenMeterView({ usedTokens: 81_000, windowTokens: 1_000_000 });
    expect(view.percentText).toBe("8%");
    expect(view.countText).toBe("81k/1000k");
    expect(view.share).toBeCloseTo(0.081);
    expect(view.level).toBe("normal");
  });

  it("uses dashes instead of hiding when a figure is missing", () => {
    expect(tokenMeterView(undefined)).toMatchObject({
      share: null,
      percentText: "—%",
      countText: "—/—",
      level: "unknown",
    });
    expect(tokenMeterView({ usedTokens: 5_000 })).toMatchObject({ percentText: "—%", countText: "5k/—" });
    expect(tokenMeterView({ usedTokens: 5_000, windowTokens: 0 })).toMatchObject({ countText: "5k/—", share: null });
  });

  it("turns orange at 75% and red at 90%", () => {
    expect(tokenMeterLevel(0.749)).toBe("normal");
    expect(tokenMeterLevel(0.75)).toBe("warning");
    expect(tokenMeterLevel(0.9)).toBe("danger");
    expect(tokenMeterView({ usedTokens: 950, windowTokens: 1000 }).level).toBe("danger");
  });

  it("marks estimated figures and clamps overflow", () => {
    expect(tokenMeterView({ usedTokens: 100, windowTokens: 1000, estimated: true }).percentText).toBe("~10%");
    expect(tokenMeterView({ usedTokens: 2000, windowTokens: 1000 }).share).toBe(1);
  });

  it("marks a reading that has not moved since the turn began as a floor", () => {
    const usage = { usedTokens: 14_567, windowTokens: 1_000_000 };
    const reading = tokenMeterReading(usage);
    const baseline = nextTokenMeterBaseline(null, "turn-1", reading);
    expect(tokenMeterIsStale(baseline, reading)).toBe(true);
    expect(tokenMeterView(usage, { stale: true })).toMatchObject({ percentText: "≥1%", countText: "≥15k/1000k" });
    // A new reading during the same turn clears it.
    const later = tokenMeterReading({ usedTokens: 57_000, windowTokens: 1_000_000 });
    expect(nextTokenMeterBaseline(baseline, "turn-1", later)).toBe(baseline);
    expect(tokenMeterIsStale(baseline, later)).toBe(false);
    // Idle agents have no baseline; a new turn takes a new one.
    expect(nextTokenMeterBaseline(baseline, null, later)).toBeNull();
    expect(nextTokenMeterBaseline(baseline, "turn-2", later)).toEqual({ turn: "turn-2", reading: later });
    // No reading at all is never "stale".
    expect(tokenMeterIsStale(nextTokenMeterBaseline(null, "t", ""), "")).toBe(false);
    expect(tokenMeterView(undefined, { stale: true }).stale).toBe(false);
  });
});
