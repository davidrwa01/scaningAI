import assert from "node:assert/strict";
import test from "node:test";
import {
  buildScanActivityDays,
  createScanActivitySummary,
  normalizeTimeZoneOffsetMinutes,
} from "./scanActivity.js";

test("normalizes timezone offsets and falls back to UTC", () => {
  assert.equal(normalizeTimeZoneOffsetMinutes("120"), 120);
  assert.equal(normalizeTimeZoneOffsetMinutes(-300), -300);
  assert.equal(normalizeTimeZoneOffsetMinutes("not-a-number"), 0);
  assert.equal(normalizeTimeZoneOffsetMinutes(undefined), 0);
  assert.equal(normalizeTimeZoneOffsetMinutes(2000), 840);
  assert.equal(normalizeTimeZoneOffsetMinutes(-2000), -720);
});

test("builds seven local calendar days for a positive UTC offset", () => {
  const days = buildScanActivityDays(new Date("2026-12-23T23:30:00.000Z"), 120);
  assert.equal(days.length, 7);
  assert.equal(days[0].date, "2026-12-18");
  assert.equal(days[0].startIso, "2026-12-17T22:00:00.000Z");
  assert.deepEqual(days[days.length - 1], {
    date: "2026-12-24",
    startIso: "2026-12-23T22:00:00.000Z",
    endIso: "2026-12-24T22:00:00.000Z",
  });
});

test("builds seven local calendar days for a negative UTC offset", () => {
  const days = buildScanActivityDays(new Date("2026-12-23T02:00:00.000Z"), -300);
  assert.equal(days[days.length - 1].date, "2026-12-22");
  assert.equal(days[days.length - 1].startIso, "2026-12-22T05:00:00.000Z");
  assert.equal(days[days.length - 1].endIso, "2026-12-23T05:00:00.000Z");
});

test("summarizes daily counts with today and seven-day totals", () => {
  const days = buildScanActivityDays(new Date("2026-12-23T12:00:00.000Z"), 0);
  const summary = createScanActivitySummary({
    days,
    counts: [2, 0, 1, 4, 0, 3, 5],
    timeZoneOffsetMinutes: 0,
  });
  assert.equal(summary.days.length, 7);
  assert.deepEqual(summary.days[6], { date: "2026-12-23", count: 5 });
  assert.equal(summary.today, 5);
  assert.equal(summary.recentSevenDays, 15);
  assert.equal(summary.timeZoneOffsetMinutes, 0);
});
