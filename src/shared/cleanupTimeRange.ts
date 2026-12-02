import type { CleanupTimeRange, HistoryFilter } from "./types";
import { createTranslator, rangeLabelKey } from "./i18n";
import type { UiLanguage } from "./i18n";

export const cleanupTimeRangeOptions: Array<{ mode: CleanupTimeRange["mode"]; label: string }> = [
  { mode: "all", label: "All time" },
  { mode: "hour", label: "Past hour" },
  { mode: "day", label: "Past day" },
  { mode: "week", label: "Past week" },
  { mode: "custom", label: "Custom range" }
];

export function cleanupTimeRangeToFilter(range: CleanupTimeRange, now = Date.now()): HistoryFilter {
  if (range.mode === "hour") return { startTime: now - 60 * 60 * 1000 };
  if (range.mode === "day") return { startTime: now - 24 * 60 * 60 * 1000 };
  if (range.mode === "week") return { startTime: now - 7 * 24 * 60 * 60 * 1000 };
  if (range.mode !== "custom") return {};

  const startTime = range.startDate ? dateBoundary(range.startDate, "00:00:00") : undefined;
  const endTime = range.endDate ? dateBoundary(range.endDate, "23:59:59.999") : undefined;
  // An incomplete or impossible date is an empty interval while the user is typing.
  if (Number.isNaN(startTime) || Number.isNaN(endTime)) return { startTime: 1, endTime: 0 };
  return { startTime, endTime };
}

function dateBoundary(value: string, time: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
  const date = new Date(`${value}T${time}`);
  const [year, month, day] = value.split("-").map(Number);
  return date.getFullYear() === year && date.getMonth() + 1 === month && date.getDate() === day
    ? date.getTime() : NaN;
}

export function emptyTimeRange(filter: HistoryFilter): boolean {
  return filter.startTime !== undefined && filter.endTime !== undefined && filter.startTime > filter.endTime;
}

export function cleanupTimeRangeLabel(range: CleanupTimeRange, language: UiLanguage = "en"): string {
  const t = createTranslator(language);
  if (range.mode !== "custom") return t(rangeLabelKey(range.mode));
  if (range.startDate && range.endDate) return t("range.to", { start: range.startDate, end: range.endDate });
  if (range.startDate) return t("range.from", { date: range.startDate });
  if (range.endDate) return t("range.before", { date: range.endDate });
  return t("range.custom");
}
