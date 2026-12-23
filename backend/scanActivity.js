export const SCAN_ACTIVITY_DAY_COUNT = 7;

const DAY_MS = 24 * 60 * 60 * 1000;
const MIN_TIME_ZONE_OFFSET_MINUTES = -12 * 60;
const MAX_TIME_ZONE_OFFSET_MINUTES = 14 * 60;

export function normalizeTimeZoneOffsetMinutes(value) {
  const numeric = typeof value === "number" ? value : Number.parseFloat(String(value ?? ""));
  if (!Number.isFinite(numeric)) return 0;
  return Math.min(
    MAX_TIME_ZONE_OFFSET_MINUTES,
    Math.max(MIN_TIME_ZONE_OFFSET_MINUTES, Math.trunc(numeric))
  );
}

export function buildScanActivityDays(now = new Date(), timeZoneOffsetMinutes = 0) {
  const offsetMinutes = normalizeTimeZoneOffsetMinutes(timeZoneOffsetMinutes);
  const nowMs = now instanceof Date ? now.getTime() : Date.parse(now);
  if (!Number.isFinite(nowMs)) throw new TypeError("A valid date is required.");
  const offsetMs = offsetMinutes * 60_000;
  const localNow = new Date(nowMs + offsetMs);
  const localTodayMidnightMs = Date.UTC(
    localNow.getUTCFullYear(),
    localNow.getUTCMonth(),
    localNow.getUTCDate()
  );

  return Array.from({ length: SCAN_ACTIVITY_DAY_COUNT }, (_, index) => {
    const localDayMidnightMs = localTodayMidnightMs - (SCAN_ACTIVITY_DAY_COUNT - 1 - index) * DAY_MS;
    return {
      date: new Date(localDayMidnightMs).toISOString().slice(0, 10),
      startIso: new Date(localDayMidnightMs - offsetMs).toISOString(),
      endIso: new Date(localDayMidnightMs + DAY_MS - offsetMs).toISOString(),
    };
  });
}

export function createScanActivitySummary({ days, counts, timeZoneOffsetMinutes = 0 }) {
  const activityDays = days.map((day, index) => ({
    date: day.date,
    count: Math.max(0, Math.trunc(Number(counts?.[index]) || 0)),
  }));
  const today = activityDays.length ? activityDays[activityDays.length - 1].count : 0;
  return {
    timeZoneOffsetMinutes: normalizeTimeZoneOffsetMinutes(timeZoneOffsetMinutes),
    days: activityDays,
    today,
    recentSevenDays: activityDays.reduce((total, day) => total + day.count, 0),
  };
}
