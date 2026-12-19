import test from "node:test";
import assert from "node:assert/strict";
import { buildLiquidityMap } from "./liquidity.js";

const DAY = 86_400;
const HOUR = 3_600;
const BASE = Date.UTC(2024, 0, 1) / 1000;

function dailyCandles(count = 10) {
  return Array.from({ length: count }, (_, index) => ({
    time: BASE + index * DAY,
    open: 100 + index,
    high: 110 + index,
    low: 90 + index,
    close: 105 + index,
    volume: 100,
  }));
}

function hourlyCandles(dayOffset, hours) {
  return Array.from({ length: hours }, (_, hour) => ({
    time: BASE + dayOffset * DAY + hour * HOUR,
    open: 100,
    high: 105 + hour,
    low: 100,
    close: 100,
    volume: 100,
  }));
}

test("buildLiquidityMap derives PDH/PDL, weekly levels, daily open, and Asian range", () => {
  const levels = buildLiquidityMap({
    timeframes: {
      D: dailyCandles(),
      "60": [...hourlyCandles(8, 7), ...hourlyCandles(9, 9)],
    },
    entryResolution: "15",
    precision: 2,
    latestPrice: 100,
  });

  const byId = Object.fromEntries(levels.map((level) => [level.id, level]));
  assert.equal(byId.pdh.price, 118);
  assert.equal(byId.pdl.price, 98);
  assert.equal(byId["daily-open"].price, 109);
  assert.equal(byId.pwh.price, 116);
  assert.equal(byId.pwl.price, 90);
  assert.equal(byId["asian-high"].price, 111);
  assert.equal(byId["asian-low"].price, 100);
  assert.equal(byId.pdh.side, "above");
  assert.equal(byId.pdl.side, "below");

  assert.equal(byId["asian-high"].swept, true);
  assert.equal(byId["asian-high"].sweepType, "SWEEP_HIGH");
  assert.equal(byId.pdh.swept, false);
  assert.equal(byId.pdl.swept, false);
  assert.equal(byId.pwh.swept, false);
  assert.equal(byId.pwl.swept, false);
  assert.equal(byId["asian-low"].swept, false);
  assert.equal(byId["daily-open"].swept, true);

  assert.deepEqual(levels.map((level) => level.price), [118, 116, 111, 109, 100, 98, 90]);
});

test("buildLiquidityMap returns an empty map without daily candles", () => {
  assert.deepEqual(buildLiquidityMap({ timeframes: {}, entryResolution: "15" }), []);
});
