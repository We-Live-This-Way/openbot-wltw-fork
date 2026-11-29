import type { ContextUsageView } from "./context-usage";

/**
 * WLTW fork: the always-visible token meter of a chat.
 *
 * The numbers are the live context state that the OpenBot desktop host pushes for each agent (and
 * each task thread) in the `contextStates` / `threadContextStates` of the `runtime-snapshot` event
 * when the client advertises the `context-usage-v1` capability: `usedTokens` is how much of the
 * model's context the agent's conversation fills now, `windowTokens` is the context window of the
 * model it runs. Nothing is estimated here: a figure the host has not sent reads as a dash, and the
 * meter never hides because one figure is missing.
 */
export const TOKEN_METER_DASH = "—";
export const TOKEN_METER_WARNING_SHARE = 0.75;
export const TOKEN_METER_DANGER_SHARE = 0.9;

export type TokenMeterLevel = "unknown" | "normal" | "warning" | "danger";

export interface TokenMeterView {
  usedTokens: number | null;
  windowTokens: number | null;
  /** used / window in 0...1, or null when either figure is missing. */
  share: number | null;
  /** "8%", "~8%" when the host marks the figure estimated, "—%" when unknown. */
  percentText: string;
  /** "81k/1000k", with a dash for each missing figure. */
  countText: string;
  level: TokenMeterLevel;
  compacting: boolean;
  estimated: boolean;
  /**
   * The agent is in a turn and the host has not sent a new reading since the turn began. Some
   * providers (opencode over ACP, for one) report usage only when a turn ends, so during a long
   * turn the figures are the floor from the last finished turn: they read with a "≥".
   */
  stale: boolean;
}

type MeterUsage = Partial<Pick<ContextUsageView, "usedTokens" | "windowTokens" | "estimated" | "compacting">>;

function count(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

/** 812 -> "812", 81_234 -> "81k", 1_000_000 -> "1000k" (the format Court asked for). */
export function formatTokenCount(tokens: number | null): string {
  const value = count(tokens);
  if (value === null) return TOKEN_METER_DASH;
  if (value < 1000) return String(Math.round(value));
  return `${Math.round(value / 1000)}k`;
}

export function tokenMeterLevel(share: number | null): TokenMeterLevel {
  if (share === null) return "unknown";
  if (share >= TOKEN_METER_DANGER_SHARE) return "danger";
  if (share >= TOKEN_METER_WARNING_SHARE) return "warning";
  return "normal";
}

export function tokenMeterView(usage: MeterUsage | undefined, options: { stale?: boolean } = {}): TokenMeterView {
  const usedTokens = count(usage?.usedTokens);
  const rawWindow = count(usage?.windowTokens);
  const windowTokens = rawWindow !== null && rawWindow > 0 ? rawWindow : null;
  const share =
    usedTokens !== null && windowTokens !== null ? Math.min(1, Math.max(0, usedTokens / windowTokens)) : null;
  const estimated = usage?.estimated ?? false;
  const stale = Boolean(options.stale) && usedTokens !== null;
  const floor = stale ? "≥" : "";
  const percentText =
    share === null ? `${TOKEN_METER_DASH}%` : `${floor}${estimated ? "~" : ""}${Math.round(share * 100)}%`;
  return {
    usedTokens,
    windowTokens,
    share,
    percentText,
    countText: `${floor}${formatTokenCount(usedTokens)}/${formatTokenCount(windowTokens)}`,
    level: tokenMeterLevel(share),
    compacting: usage?.compacting ?? false,
    estimated,
    stale,
  };
}

export interface TokenMeterBaseline {
  turn: string;
  reading: string;
}

/** The figures that identify one host reading. */
export function tokenMeterReading(usage: MeterUsage | undefined): string {
  return usage ? `${usage.usedTokens ?? ""}/${usage.windowTokens ?? ""}` : "";
}

/**
 * The reading remembered when the agent's current turn began (or when the chat opened mid-turn).
 * `null` when the agent is idle.
 */
export function nextTokenMeterBaseline(
  previous: TokenMeterBaseline | null,
  busyTurn: string | null,
  reading: string,
): TokenMeterBaseline | null {
  if (busyTurn === null) return null;
  return previous?.turn === busyTurn ? previous : { turn: busyTurn, reading };
}

export function tokenMeterIsStale(baseline: TokenMeterBaseline | null, reading: string): boolean {
  return baseline !== null && reading !== "" && baseline.reading === reading;
}
