import test from "node:test";
import assert from "node:assert/strict";
import { assessVolatility, buildMarketContext, getTradingSession } from "./marketContext.js";

const MONDAY = Date.UTC(2024, 0, 8);

function at(hour, minute = 0) {
  return MONDAY + hour * 3_600_000 + minute * 60_000;
}

test("getTradingSession classifies the forex sessions and the weekend", () => {
  assert.equal(getTradingSession(at(8)).id, "london");
  assert.equal(getTradingSession(at(8)).quality, "prime");
  assert.equal(getTradingSession(at(13)).id, "overlap");
  assert.equal(getTradingSession(at(13)).quality, "prime");
  assert.equal(getTradingSession(at(17)).id, "newyork");
  assert.equal(getTradingSession(at(17)).quality, "active");
  assert.equal(getTradingSession(at(2)).id, "asia");
  assert.equal(getTradingSession(at(2)).quality, "quiet");
  assert.equal(getTradingSession(at(21, 30)).id, "rollover");
  assert.equal(getTradingSession(at(21, 30)).quality, "dead");

  const saturday = Date.UTC(2024, 0, 13, 12);
  assert.equal(getTradingSession(saturday).id, "closed");
  const sunday = Date.UTC(2024, 0, 14, 12);
  assert.equal(getTradingSession(sunday).id, "closed");
  const sundayLate = Date.UTC(2024, 0, 14, 23);
  assert.equal(getTradingSession(sundayLate).id, "asia");
});

function rangeCandles(ranges, step = 900) {
  return ranges.map((range, index) => {
    const close = 100;
    return {
      time: MONDAY / 1000 + index * step,
      open: close,
      high: close + range / 2,
      low: close - range / 2,
      close,
      volume: 100,
    };
  });
}

test("assessVolatility flags compressed and expanded ATR regimes", () => {
  const normal = rangeCandles(Array.from({ length: 40 }, (_, index) => index % 2 === 0 ? 0.6 : 1.4));
  const compressed = rangeCandles([
    ...Array.from({ length: 25 }, () => 1),
    ...Array.from({ length: 15 }, () => 0.1),
  ]);
  const expanded = rangeCandles([
    ...Array.from({ length: 25 }, () => 0.2),
    ...Array.from({ length: 15 }, () => 5),
  ]);

  const normalResult = assessVolatility(normal, 2);
  assert.equal(normalResult.available, true);
  assert.equal(normalResult.regime, "normal");
  assert.equal(typeof normalResult.atr, "number");

  const compressedResult = assessVolatility(compressed, 2);
  assert.equal(compressedResult.regime, "low");
  assert.match(compressedResult.summary, /compressed/i);

  const expandedResult = assessVolatility(expanded, 2);
  assert.equal(expandedResult.regime, "high");
  assert.match(expandedResult.summary, /expanded/i);

  const insufficient = assessVolatility(rangeCandles([1, 1]), 2);
  assert.equal(insufficient.available, false);
  assert.equal(insufficient.regime, "unknown");
});

test("buildMarketContext combines session and volatility with a reference time", () => {
  const context = buildMarketContext({
    candles: rangeCandles(Array.from({ length: 40 }, () => 1)),
    timeMs: at(8),
    precision: 2,
  });
  assert.equal(context.session.id, "london");
  assert.equal(context.volatility.available, true);
  assert.equal(context.referenceTime, at(8));
});
