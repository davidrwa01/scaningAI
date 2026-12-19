import test from "node:test";
import assert from "node:assert/strict";
import {
  analyzeSmcCandles,
  buildOutcomeSetup,
  evaluateSetupOutcome,
  SMC_OUTCOMES,
} from "./smc.js";

const BASE_TIME = 1_700_000_000;
const BAR_SECONDS = 60;

function risingCandles(count = 20) {
  return Array.from({ length: count }, (_, index) => ({
    time: BASE_TIME + index * BAR_SECONDS,
    open: 100 + index,
    high: 100.8 + index,
    low: 99.7 + index,
    close: 100.6 + index,
    volume: 100,
  }));
}

function candle(time, open, high, low, close) {
  return { time, open, high, low, close, volume: 100 };
}

const bullishSetup = {
  direction: "BULLISH",
  orderType: "BUY_LIMIT",
  entryLow: 100,
  entryHigh: 101,
  stopLoss: 98,
  takeProfit1: 104,
  takeProfit2: 106,
  invalidationLevel: 99.2,
};

const createdSec = BASE_TIME + BAR_SECONDS;
const createdAt = new Date(createdSec * 1000).toISOString();

test("analyzeSmcCandles builds an ordered bullish limit setup from rising candles", () => {
  const { analysis, smc } = analyzeSmcCandles({
    candles: risingCandles(),
    symbol: "EURUSD",
    displaySymbol: "EUR/USD",
    resolution: "1h",
    timeframeLabel: "1H",
  });

  assert.equal(SMC_OUTCOMES.includes("TP2_HIT"), true);
  assert.equal(smc.orderType, "BUY_LIMIT");
  assert.equal(analysis.bias, "BULLISH");
  assert.equal(analysis.symbol, "EUR/USD");
  assert.equal(smc.structure, "BULLISH");
  assert.ok(smc.entryRange.low > 0 && smc.entryRange.low < smc.entryRange.high);
  assert.ok(smc.stopLoss < smc.entryRange.low);
  assert.ok(smc.takeProfit1 > smc.entryRange.high);
  assert.ok(smc.takeProfit2 > smc.takeProfit1);
  assert.ok(smc.invalidationLevel <= smc.entryRange.low);
  assert.ok(smc.stopLoss < smc.entryRange.low && smc.stopLoss < smc.invalidationLevel);
  assert.ok(smc.riskReward.ratioTp1 >= 2);
  assert.ok(smc.riskReward.ratioTp2 >= 3);
  assert.match(smc.invalidationRule, /Cancel the pending BUY_LIMIT/);
  assert.match(analysis.reasoning, /Price shifted bullish/);
  assert.deepEqual(analysis.smc, smc);

  const setup = buildOutcomeSetup({ ...analysis, mode: "live" });
  assert.ok(setup);
  assert.equal(setup.direction, "BULLISH");
  assert.equal(setup.entryLow, smc.entryRange.low);
  assert.equal(setup.entryHigh, smc.entryRange.high);
  assert.equal(setup.takeProfit2, smc.takeProfit2);
});

test("analyzeSmcCandles returns NO_SETUP when there is not enough data", () => {
  const { analysis, smc } = analyzeSmcCandles({
    candles: risingCandles(4),
    symbol: "EURUSD",
    displaySymbol: "EUR/USD",
    resolution: "1h",
    timeframeLabel: "1H",
  });

  assert.equal(smc.orderType, "NO_SETUP");
  assert.equal(analysis.bias, "NEUTRAL");
  assert.equal(analysis.entryZone, "");
  assert.equal(buildOutcomeSetup({ ...analysis, mode: "live" }), null);
});

test("analyzeSmcCandles identifies a liquidity sweep of a prior swing low", () => {
  const sweepCandles = [
    candle(BASE_TIME, 100.0, 100.5, 99.5, 100.0),
    candle(BASE_TIME + BAR_SECONDS, 100.0, 100.6, 99.2, 100.1),
    candle(BASE_TIME + BAR_SECONDS * 2, 100.1, 100.4, 98.0, 100.2),
    candle(BASE_TIME + BAR_SECONDS * 3, 100.2, 100.7, 99.0, 100.3),
    candle(BASE_TIME + BAR_SECONDS * 4, 100.3, 100.8, 98.5, 100.5),
    candle(BASE_TIME + BAR_SECONDS * 5, 100.5, 100.9, 97.5, 100.0),
    candle(BASE_TIME + BAR_SECONDS * 6, 100.0, 101.0, 99.5, 100.4),
  ];
  const { smc } = analyzeSmcCandles({
    candles: sweepCandles,
    symbol: "EURUSD",
    displaySymbol: "EUR/USD",
    resolution: "1h",
    timeframeLabel: "1H",
  });

  assert.ok(smc.liquiditySweep);
  assert.equal(smc.liquiditySweep.type, "SWEEP_LOW");
  assert.equal(smc.liquiditySweep.direction, "BULLISH");
  assert.equal(smc.liquiditySweep.level, 98);
  assert.equal(smc.liquiditySweep.close, 100);
  assert.equal(smc.liquiditySweep.sweptAt, BASE_TIME + BAR_SECONDS * 5);
});

test("evaluateSetupOutcome ignores candles before the scan and waits for a completed candle", () => {
  const preScanFill = candle(createdSec - BAR_SECONDS, 100, 110, 97, 105);
  const result = evaluateSetupOutcome({
    setup: bullishSetup,
    candles: [preScanFill],
    createdAt,
  });

  assert.equal(result.outcome, "PENDING");
  assert.equal(result.checkedCandles, 0);
  assert.match(result.outcomeReason, /Waiting for a completed candle/);

  const empty = evaluateSetupOutcome({ setup: bullishSetup, candles: [], createdAt });
  assert.equal(empty.outcome, "PENDING");
});

test("evaluateSetupOutcome invalidates a setup that closes beyond invalidation before filling", () => {
  const result = evaluateSetupOutcome({
    setup: bullishSetup,
    candles: [candle(createdSec, 99.5, 99.8, 98.8, 99.0)],
    createdAt,
  });

  assert.equal(result.outcome, "INVALIDATED");
  assert.equal(result.entered, false);
  assert.match(result.outcomeReason, /before the BUY_LIMIT filled/);
});

test("evaluateSetupOutcome treats a same-candle stop before TP1 conservatively as SL_HIT", () => {
  const result = evaluateSetupOutcome({
    setup: bullishSetup,
    candles: [candle(createdSec, 101, 102, 97.5, 99.5)],
    createdAt,
  });

  assert.equal(result.outcome, "SL_HIT");
  assert.equal(result.entered, true);
  assert.equal(result.entryCandleTime, createdSec);
  assert.match(result.outcomeReason, /before TP1/);
});

test("evaluateSetupOutcome reports pending after fill, TP1, TP2, and preserves TP1 after a later stop", () => {
  const pending = evaluateSetupOutcome({
    setup: bullishSetup,
    candles: [candle(createdSec, 102, 102.5, 100.5, 102)],
    createdAt,
  });
  assert.equal(pending.outcome, "PENDING");
  assert.equal(pending.entered, true);
  assert.match(pending.outcomeReason, /was filled/);

  const tp1 = evaluateSetupOutcome({
    setup: bullishSetup,
    candles: [
      candle(createdSec, 102, 102.5, 100.5, 102),
      candle(createdSec + BAR_SECONDS, 102, 104.5, 101.5, 103.5),
    ],
    createdAt,
  });
  assert.equal(tp1.outcome, "TP1_HIT");
  assert.equal(tp1.tp1CandleTime, createdSec + BAR_SECONDS);
  assert.match(tp1.outcomeReason, /waiting for TP2/);

  const tp1ThenStop = evaluateSetupOutcome({
    setup: bullishSetup,
    candles: [
      candle(createdSec, 102, 102.5, 100.5, 102),
      candle(createdSec + BAR_SECONDS, 102, 104.5, 101.5, 103.5),
      candle(createdSec + BAR_SECONDS * 2, 103, 103.2, 97, 98.5),
    ],
    createdAt,
  });
  assert.equal(tp1ThenStop.outcome, "TP1_HIT");
  assert.match(tp1ThenStop.outcomeReason, /was later hit/);

  const tp2 = evaluateSetupOutcome({
    setup: bullishSetup,
    candles: [
      candle(createdSec, 102, 102.5, 100.5, 102),
      candle(createdSec + BAR_SECONDS, 102, 104.5, 101.5, 103.5),
      candle(createdSec + BAR_SECONDS * 2, 103.5, 106.5, 103, 106),
    ],
    createdAt,
  });
  assert.equal(tp2.outcome, "TP2_HIT");
  assert.equal(tp2.exitCandleTime, createdSec + BAR_SECONDS * 2);
});
