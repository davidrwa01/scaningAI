import test from "node:test";
import assert from "node:assert/strict";
import { analyzeTopDownCandles } from "./topDown.js";
import { buildOutcomeSetup } from "./smc.js";

const BASE_TIME = 1_700_000_000;
const DAY = 86_400;

function candlesFromCloses(closes, { spread = 1, step = DAY } = {}) {
  return closes.map((close, index) => ({
    time: BASE_TIME + index * step,
    open: close,
    high: close + spread,
    low: close - spread,
    close,
    volume: 100,
  }));
}

const entryCandles = candlesFromCloses([92.5, 93, 93.5, 94, 93], { spread: 0.5, step: 900 });
const dailyCandles = candlesFromCloses(
  Array.from({ length: 60 }, (_, index) => 150 - index),
  { spread: 2 }
);
const h4Candles = candlesFromCloses([100, 101, 102, 103, 104], { step: 4 * 3600 });
const h1Candles = candlesFromCloses([100, 101, 102, 103, 104], { step: 3600 });
const fiveMinuteCandles = candlesFromCloses([92.5, 93, 93.5, 94, 93], { spread: 0.5, step: 300 });

function timeframeResult({
  structure = "RANGE",
  orderType = "NO_SETUP",
  orderBlock = null,
  fvg = null,
  entryRange = null,
  riskReward = null,
  stopLoss = null,
  takeProfit1 = null,
  takeProfit2 = null,
  invalidationLevel = null,
  lastBos = null,
  choch = null,
  events = [],
  liquiditySweep = null,
} = {}) {
  const bias = structure === "RANGE" ? "NEUTRAL" : structure;
  const smc = {
    structure,
    orderType,
    orderBlock,
    fvg,
    entryRange,
    riskReward,
    stopLoss,
    takeProfit1,
    takeProfit2,
    invalidationLevel,
    lastBos,
    choch,
    events,
    liquiditySweep,
    invalidationRule: "",
  };
  const analysis = {
    symbol: "EUR/USD",
    timeframe: "test",
    trend: structure === "RANGE" ? "Ranging market structure" : `${structure} market structure`,
    bias,
    confidence: "Medium (70%)",
    entryZone: "",
    stopLoss: "",
    takeProfit1: "",
    takeProfit2: "",
    keyLevels: [],
    patterns: [],
    reasoning: "Base setup.",
    smc,
  };
  return { analysis, smc };
}

const bullishEvent = { type: "BOS", direction: "BULLISH", level: 94, close: 94.2 };
const bullishOrderBlock = { direction: "BULLISH", low: 92, high: 95, startTime: BASE_TIME, endTime: BASE_TIME + DAY };
const bullishEntry = timeframeResult({
  structure: "BULLISH",
  orderType: "BUY_LIMIT",
  orderBlock: { direction: "BULLISH", low: 92.5, high: 93.5, startTime: BASE_TIME, endTime: BASE_TIME + 900 },
  entryRange: { low: 92.5, high: 93.5 },
  riskReward: { entry: 93, risk: 2, rewardTp1: 4, rewardTp2: 6, ratioTp1: 2, ratioTp2: 3 },
  stopLoss: 91,
  takeProfit1: 97,
  takeProfit2: 99,
  invalidationLevel: 91.5,
  lastBos: bullishEvent,
  events: [bullishEvent],
});

function buildAnalyses({
  daily = timeframeResult({ structure: "BULLISH" }),
  entry = bullishEntry,
  fiveMinute = bullishEntry,
} = {}) {
  return {
    D: daily,
    "240": timeframeResult({ structure: "BULLISH", orderBlock: bullishOrderBlock }),
    "60": timeframeResult({ structure: "BULLISH" }),
    "5": fiveMinute,
    entry,
  };
}

function analyzeWith(analyses, entryResolution = "15", {
  daily = dailyCandles,
  newsRisk = null,
  entryCandles: entryCandlesOverride = entryCandles,
} = {}) {
  return analyzeTopDownCandles({
    timeframes: {
      D: daily,
      "240": h4Candles,
      "60": h1Candles,
      "5": fiveMinuteCandles,
      [entryResolution]: entryCandlesOverride,
    },
    symbol: "OANDA:EUR_USD",
    displaySymbol: "EUR/USD",
    entryResolution,
    newsRisk,
    analyzeTimeframe: ({ resolution }) =>
      resolution === entryResolution ? analyses.entry : analyses[resolution],
  });
}

test("aligned daily, 4H, and entry structure produce a tradeable top-down setup", () => {
  const { analysis, smc, topDown } = analyzeWith(buildAnalyses());

  assert.equal(topDown.decision, "TRADE");
  assert.equal(topDown.direction, "BULLISH");
  assert.equal(topDown.score.passed, 5);
  assert.equal(topDown.score.total, 5);
  assert.equal(topDown.score.percent, 100);
  assert.equal(analysis.bias, "BULLISH");
  assert.equal(smc.orderType, "BUY_LIMIT");
  assert.equal(analysis.smc, smc);
  assert.equal(analysis.topDown.decision, "TRADE");
  assert.equal(topDown.layers.length, 6);
  assert.equal(topDown.layers[0].timeframe, "1D / 4H");
  assert.equal(topDown.timeframes[0].resolution, "D");
  assert.equal(topDown.layers[5].id, "review");
  assert.equal(topDown.dealingRange.zone, "DISCOUNT");
  assert.equal(topDown.poi.label, "4H");
  assert.equal(topDown.poi.kind, "Order block");
  assert.equal(topDown.risk.perTradeRiskPercent.min, 0.5);
  assert.equal(topDown.risk.ratioTp1, 2);
  assert.equal(topDown.risk.ratioToHtfTarget > 2, true);
  assert.equal(topDown.checklist.find((item) => item.id === "news").manual, true);
  assert.equal(topDown.aggressiveEntry, null);

  const setup = buildOutcomeSetup({ ...analysis, mode: "live" });
  assert.ok(setup);
  assert.equal(setup.direction, "BULLISH");
});

test("a high-impact news window downgrades a ready setup and blocks the aggressive entry", () => {
  const newsRisk = {
    status: "block",
    summary: "High-impact USD CPI in 10 min.",
    event: { title: "CPI", currency: "USD", impact: "high", time: BASE_TIME * 1000 },
  };
  const { analysis, smc, topDown } = analyzeWith(buildAnalyses(), "15", { newsRisk });

  assert.equal(topDown.decision, "WAIT");
  assert.equal(topDown.newsRisk.status, "block");
  assert.equal(analysis.bias, "NEUTRAL");
  assert.equal(smc.orderType, "NO_SETUP");
  assert.equal(topDown.checklist.find((item) => item.id === "news").passed, false);
  assert.equal(topDown.aggressiveEntry, null);
  assert.match(topDown.aggressiveEntryReason, /news window/i);
  assert.match(analysis.patterns.join(" "), /High-impact news window/);
  assert.match(analysis.trend, /high-impact news window/);
  assert.equal(buildOutcomeSetup({ ...analysis, mode: "live" }), null);
});

test("clear news keeps the setup tradeable and exposes liquidity levels", () => {
  const newsRisk = { status: "clear", summary: "No high-impact EUR/USD events within 60 minutes." };
  const { analysis, topDown } = analyzeWith(buildAnalyses(), "15", { newsRisk });

  assert.equal(topDown.decision, "TRADE");
  assert.equal(topDown.checklist.find((item) => item.id === "news").passed, true);
  assert.equal(topDown.newsRisk.status, "clear");
  assert.ok(topDown.liquidityLevels.length > 0);
  assert.equal(topDown.liquidityLevels.some((level) => level.id === "pdh"), true);
  assert.equal(topDown.liquidityLevels.some((level) => level.id === "pdl"), true);
  assert.equal(analysis.keyLevels.some((level) => level.startsWith("Previous day high")), true);
});

test("a dead session suppresses the aggressive entry and reports market context", () => {
  const deadStart = Date.UTC(2024, 0, 9, 20, 10) / 1000;
  const deadEntry = entryCandles.map((candle, index) => ({
    ...candle,
    time: deadStart + index * 900,
  }));
  const entry = timeframeResult({ structure: "BULLISH", orderType: "NO_SETUP" });
  const { topDown } = analyzeWith(buildAnalyses({ entry }), "15", { entryCandles: deadEntry });

  assert.equal(topDown.decision, "WAIT");
  assert.equal(topDown.marketContext.session.id, "rollover");
  assert.equal(topDown.marketContext.session.quality, "dead");
  assert.equal(topDown.marketContext.volatility.available, false);
  assert.equal(topDown.aggressiveEntry, null);
  assert.match(topDown.aggressiveEntryReason, /rollover/i);
  assert.equal(topDown.checklist.find((item) => item.id === "market").passed, null);
});

test("conflicting daily and 4H structure blocks the setup", () => {
  const analyses = buildAnalyses({ daily: timeframeResult({ structure: "BEARISH" }) });
  const { analysis, smc, topDown } = analyzeWith(analyses);

  assert.equal(topDown.decision, "NO TRADE");
  assert.equal(topDown.direction, null);
  assert.equal(analysis.bias, "NEUTRAL");
  assert.equal(smc.orderType, "NO_SETUP");
  assert.equal(topDown.pendingEntry, null);
  assert.equal(analysis.entryZone, "");
  assert.equal(analysis.stopLoss, "");
  assert.match(analysis.trend, /conflict/i);
  assert.equal(buildOutcomeSetup({ ...analysis, mode: "live" }), null);
});

test("aligned HTF bias without entry confirmation waits instead of trading", () => {
  const bearishEvent = { type: "CHoCH", direction: "BEARISH", level: 92, close: 91.8 };
  const bearishEntry = timeframeResult({
    structure: "BEARISH",
    orderType: "SELL_LIMIT",
    orderBlock: { direction: "BEARISH", low: 92.5, high: 93.5, startTime: BASE_TIME, endTime: BASE_TIME + 900 },
    entryRange: { low: 92.5, high: 93.5 },
    riskReward: { entry: 93, risk: 2, rewardTp1: 4, rewardTp2: 6, ratioTp1: 2, ratioTp2: 3 },
    stopLoss: 95,
    takeProfit1: 89,
    takeProfit2: 87,
    invalidationLevel: 94.5,
    choch: bearishEvent,
    events: [bearishEvent],
  });
  const { analysis, smc, topDown } = analyzeWith(buildAnalyses({ entry: bearishEntry }));

  assert.equal(topDown.decision, "WAIT");
  assert.equal(analysis.bias, "NEUTRAL");
  assert.equal(smc.orderType, "NO_SETUP");
  assert.equal(topDown.layers.find((layer) => layer.id === "confirmation").status, "fail");
  assert.match(analysis.trend, /waiting for/i);
  assert.equal(buildOutcomeSetup({ ...analysis, mode: "live" }), null);
  assert.ok(topDown.aggressiveEntry);
  assert.equal(topDown.aggressiveEntry.direction, "BULLISH");
  assert.equal(topDown.aggressiveEntry.timeframe, "5m");
  assert.equal(topDown.aggressiveEntry.ratioTp1, 2);
  assert.match(topDown.aggressiveEntry.trigger, /BOS bullish/i);
  assert.match(topDown.aggressiveEntry.note, /not tracked/i);
  assert.equal(topDown.aggressiveEntryReason, null);
  assert.equal(topDown.pendingEntry.source, "5M_AGGRESSIVE");
  assert.equal(topDown.pendingEntry.timeframe, "5m");
  assert.equal(topDown.pendingEntry.entry, 93);
  assert.equal(analysis.entryZone, "93.00000");
  assert.match(analysis.reasoning, /pending bullish plan/i);
});

test("a 5m liquidity sweep triggers the aggressive entry without an aligned event", () => {
  const bullishSweep = {
    type: "SWEEP_LOW",
    direction: "BULLISH",
    level: 92.2,
    pivotTime: BASE_TIME,
    sweptAt: BASE_TIME + 1200,
    close: 92.8,
  };
  const bearishEvent = { type: "CHoCH", direction: "BEARISH", level: 92, close: 91.8 };
  const bearishEntry = timeframeResult({
    structure: "BEARISH",
    orderType: "SELL_LIMIT",
    orderBlock: { direction: "BEARISH", low: 92.5, high: 93.5, startTime: BASE_TIME, endTime: BASE_TIME + 900 },
    entryRange: { low: 92.5, high: 93.5 },
    riskReward: { entry: 93, risk: 2, rewardTp1: 4, rewardTp2: 6, ratioTp1: 2, ratioTp2: 3 },
    stopLoss: 95,
    takeProfit1: 89,
    takeProfit2: 87,
    invalidationLevel: 94.5,
    choch: bearishEvent,
    events: [bearishEvent],
  });
  const fiveMinute = timeframeResult({
    structure: "BULLISH",
    orderType: "BUY_LIMIT",
    orderBlock: { direction: "BULLISH", low: 92.5, high: 93.5, startTime: BASE_TIME, endTime: BASE_TIME + 300 },
    entryRange: { low: 92.5, high: 93.5 },
    riskReward: { entry: 93, risk: 2, rewardTp1: 4, rewardTp2: 6, ratioTp1: 2, ratioTp2: 3 },
    stopLoss: 91,
    takeProfit1: 97,
    takeProfit2: 99,
    invalidationLevel: 91.5,
    liquiditySweep: bullishSweep,
  });
  const { analysis, topDown } = analyzeWith(buildAnalyses({ entry: bearishEntry, fiveMinute }));

  assert.equal(topDown.decision, "WAIT");
  assert.ok(topDown.aggressiveEntry);
  assert.match(topDown.aggressiveEntry.trigger, /liquidity sweep below 92\.2/i);
  assert.equal(topDown.aggressiveEntry.sweep.type, "SWEEP_LOW");
  assert.equal(topDown.liquiditySweep.label, "5m");
  assert.equal(topDown.liquiditySweep.type, "SWEEP_LOW");
  assert.equal(topDown.liquiditySweep.level, 92.2);
  assert.equal(topDown.layers.find((layer) => layer.id === "confirmation").status, "warn");
  assert.equal(topDown.pendingEntry.source, "5M_AGGRESSIVE");
  assert.match(analysis.patterns.join(" "), /5m liquidity sweep/i);
  assert.match(analysis.keyLevels.join(" "), /5m liquidity sweep below 92\.2/i);
});

test("an unconfirmed setup displays an HTF point-of-interest pending entry", () => {
  const analyses = buildAnalyses({
    entry: timeframeResult({ structure: "RANGE", orderType: "NO_SETUP" }),
    fiveMinute: timeframeResult({ structure: "BULLISH", orderType: "NO_SETUP" }),
  });
  const { analysis, smc, topDown } = analyzeWith(analyses);

  assert.equal(topDown.decision, "WAIT");
  assert.ok(topDown.pendingEntry);
  assert.equal(topDown.pendingEntry.source, "HTF_POI");
  assert.equal(topDown.pendingEntry.timeframe, "4H");
  assert.equal(topDown.pendingEntry.entryLow, 92);
  assert.equal(topDown.pendingEntry.entryHigh, 95);
  assert.equal(topDown.pendingEntry.entry, 93.5);
  assert.equal(topDown.pendingEntry.stopLoss, 91.7);
  assert.equal(topDown.pendingEntry.takeProfit1, 97.1);
  assert.equal(topDown.pendingEntry.takeProfit2, 98.9);
  assert.equal(topDown.pendingEntry.ratioTp1, 2);
  assert.match(topDown.pendingEntry.invalidationRule, /Cancel the pending BUY_LIMIT/);
  assert.equal(analysis.entryZone, "93.50000");
  assert.equal(analysis.stopLoss, "91.70000");
  assert.equal(smc.orderType, "NO_SETUP");
  assert.equal(buildOutcomeSetup({ ...analysis, mode: "live" }), null);
});

test("premium price blocks the aggressive 5m entry", () => {
  const premiumDaily = candlesFromCloses(
    Array.from({ length: 60 }, (_, index) => 100 + index),
    { spread: 2 }
  );
  const { topDown } = analyzeWith(buildAnalyses(), "15", { daily: premiumDaily });

  assert.equal(topDown.decision, "WAIT");
  assert.equal(topDown.layers.find((layer) => layer.id === "premiumDiscount").status, "fail");
  assert.equal(topDown.aggressiveEntry, null);
  assert.match(topDown.aggressiveEntryReason, /HTF/i);
});

test("no aligned 5m trigger means no aggressive entry", () => {
  const bearishEvent = { type: "CHoCH", direction: "BEARISH", level: 92, close: 91.8 };
  const bearishEntry = timeframeResult({
    structure: "BEARISH",
    orderType: "SELL_LIMIT",
    orderBlock: { direction: "BEARISH", low: 92.5, high: 93.5, startTime: BASE_TIME, endTime: BASE_TIME + 900 },
    entryRange: { low: 92.5, high: 93.5 },
    riskReward: { entry: 93, risk: 2, rewardTp1: 4, rewardTp2: 6, ratioTp1: 2, ratioTp2: 3 },
    stopLoss: 95,
    takeProfit1: 89,
    takeProfit2: 87,
    invalidationLevel: 94.5,
    choch: bearishEvent,
    events: [bearishEvent],
  });
  const analyses = buildAnalyses({
    entry: bearishEntry,
    fiveMinute: timeframeResult({ structure: "BULLISH", orderType: "NO_SETUP" }),
  });
  const { topDown } = analyzeWith(analyses);

  assert.equal(topDown.decision, "WAIT");
  assert.equal(topDown.aggressiveEntry, null);
  assert.match(topDown.aggressiveEntryReason, /5m/i);
});

test("a daily entry timeframe also supplies the daily macro layer", () => {
  const result = analyzeTopDownCandles({
    timeframes: {
      D: dailyCandles,
      "240": h4Candles,
      "60": h1Candles,
    },
    symbol: "OANDA:EUR_USD",
    displaySymbol: "EUR/USD",
    entryResolution: "D",
    analyzeTimeframe: ({ resolution }) => {
      if (resolution === "W") return timeframeResult({ structure: "BULLISH" });
      if (resolution === "D") return bullishEntry;
      if (resolution === "240") return timeframeResult({ structure: "BULLISH", orderBlock: bullishOrderBlock });
      return timeframeResult({ structure: "BULLISH" });
    },
  });

  assert.equal(result.topDown.layers[0].status, "pass");
  assert.equal(result.topDown.direction, "BULLISH");
  const dailySummary = result.topDown.timeframes.find((item) => item.resolution === "D");
  assert.equal(dailySummary.available, true);
  assert.equal(dailySummary.structure, "BULLISH");
});

test("missing higher-timeframe data returns NO TRADE without throwing", () => {
  const result = analyzeTopDownCandles({
    timeframes: { "15": candlesFromCloses([100, 101, 102, 103, 104], { spread: 0.5, step: 900 }) },
    symbol: "OANDA:EUR_USD",
    displaySymbol: "EUR/USD",
    entryResolution: "15",
  });

  assert.equal(result.topDown.decision, "NO TRADE");
  assert.equal(result.analysis.bias, "NEUTRAL");
  assert.equal(result.topDown.timeframes.filter((item) => item.available === false).length, 3);
  assert.equal(result.topDown.dealingRange.resolution, "15");
});
