import { analyzeSmcCandles } from "./smc.js";
import { buildLiquidityMap } from "./liquidity.js";
import { buildMarketContext } from "./marketContext.js";

const DEFAULT_RESOLUTION_LABELS = {
  "1": "1m",
  "5": "5m",
  "15": "15m",
  "30": "30m",
  "60": "1H",
  "240": "4H",
  D: "1D",
  W: "1W",
  M: "1M",
};

const HTF_RESOLUTIONS = ["D", "240", "60"];
const AGGRESSIVE_RESOLUTION = "5";

function roundPrice(value, decimals = 5) {
  if (!Number.isFinite(value)) return null;
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

function getPricePrecision(displaySymbol, symbol) {
  const label = `${displaySymbol || ""} ${symbol || ""}`.toUpperCase();
  if (label.includes("XAU")) return 2;
  if (label.includes("XAG")) return 3;
  if (label.includes("JPY")) return 3;
  return 5;
}

function formatPrice(value, decimals = 5) {
  const rounded = roundPrice(Number(value), decimals);
  return rounded === null ? "" : rounded.toFixed(decimals);
}

function formatRatio(value) {
  return Number.isFinite(value) ? Number(value.toFixed(2)) : null;
}

function getStructure(analysis) {
  const structure = analysis?.smc?.structure;
  return structure === "BULLISH" || structure === "BEARISH" ? structure : "RANGE";
}

function structureWord(direction) {
  if (direction === "BULLISH") return "bullish";
  if (direction === "BEARISH") return "bearish";
  return "ranging";
}

function getLastEvent(smc) {
  const events = Array.isArray(smc?.events) ? smc.events : [];
  if (events.length) return events[events.length - 1];
  return smc?.choch || smc?.lastBos || null;
}

function buildDealingRange(candles, lookback = 60) {
  const source = (Array.isArray(candles) ? candles : [])
    .slice()
    .sort((left, right) => Number(left?.time) - Number(right?.time))
    .filter((candle) => [candle?.high, candle?.low, candle?.close].every(Number.isFinite))
    .map((candle) => ({
      high: Number(candle.high),
      low: Number(candle.low),
      close: Number(candle.close),
    }));
  const slice = source.slice(-lookback);
  if (!slice.length) return null;
  const high = Math.max(...slice.map((candle) => candle.high));
  const low = Math.min(...slice.map((candle) => candle.low));
  const close = slice[slice.length - 1].close;
  const equilibrium = (high + low) / 2;
  const position = high > low ? (close - low) / (high - low) : 0.5;
  return {
    high,
    low,
    close,
    equilibrium,
    position: Math.min(Math.max(position, 0), 1),
  };
}

function pickPoi({ analyses, direction, latestClose, equilibrium }) {
  const candidates = [];
  for (const resolution of ["240", "60"]) {
    const orderBlock = analyses[resolution]?.smc?.orderBlock;
    if (!orderBlock || orderBlock.direction !== direction) continue;
    const low = Number(orderBlock.low);
    const high = Number(orderBlock.high);
    if (!Number.isFinite(low) || !Number.isFinite(high) || high <= low) continue;
    const onCorrectSide = direction === "BULLISH" ? low <= latestClose : high >= latestClose;
    if (!onCorrectSide) continue;
    const midpoint = (low + high) / 2;
    const fvg = analyses[resolution]?.smc?.fvg;
    candidates.push({
      resolution,
      kind: "Order block",
      low,
      high,
      midpoint,
      inDiscount: Number.isFinite(equilibrium)
        ? direction === "BULLISH"
          ? midpoint <= equilibrium
          : midpoint >= equilibrium
        : null,
      hasFvgConfluence: Boolean(fvg && fvg.direction === direction),
    });
  }
  if (candidates.length) {
    candidates.sort((left, right) => {
      if (left.inDiscount !== right.inDiscount) return left.inDiscount ? -1 : 1;
      return direction === "BULLISH" ? right.high - left.high : left.low - right.low;
    });
    return { ...candidates[0], derivedFromEntry: false };
  }

  const entryBlock = analyses.entry?.smc?.orderBlock;
  if (entryBlock && entryBlock.direction === direction) {
    const low = Number(entryBlock.low);
    const high = Number(entryBlock.high);
    if (Number.isFinite(low) && Number.isFinite(high) && high > low) {
      const onCorrectSide = direction === "BULLISH" ? low <= latestClose : high >= latestClose;
      if (onCorrectSide) {
        return {
          resolution: "entry",
          kind: "Entry-timeframe order block",
          low,
          high,
          midpoint: (low + high) / 2,
          inDiscount: null,
          hasFvgConfluence: false,
          derivedFromEntry: true,
        };
      }
    }
  }
  return null;
}

function buildTimeframeSummary(resolution, label, analysis) {
  if (!analysis) {
    return { resolution, label, available: false };
  }
  const lastEvent = getLastEvent(analysis.smc);
  return {
    resolution,
    label,
    available: true,
    structure: getStructure(analysis),
    bias: analysis.analysis?.bias || "NEUTRAL",
    orderType: analysis.smc?.orderType || "NO_SETUP",
    lastEvent: lastEvent ? `${lastEvent.type || "BOS"} ${lastEvent.direction || ""}`.trim() : null,
    lastEventLevel: lastEvent?.level ?? null,
  };
}

function buildAggressiveEntry({ analyses, direction, range, precision, label }) {
  const ltf = analyses[AGGRESSIVE_RESOLUTION];
  if (!ltf) {
    return { entry: null, reason: `${label} candles are unavailable for an aggressive entry.` };
  }
  const ltfSmc = ltf.smc || {};
  const ltfStructure = getStructure(ltf);
  const expectedOrder = direction === "BULLISH" ? "BUY_LIMIT" : "SELL_LIMIT";
  const lastEvent = getLastEvent(ltfSmc);
  const ltfSweep = ltfSmc.liquiditySweep || null;
  const eventAligned = Boolean(lastEvent && lastEvent.direction === direction);
  const sweepAligned = Boolean(ltfSweep && ltfSweep.direction === direction);
  if (ltfStructure !== direction || ltfSmc.orderType !== expectedOrder) {
    return { entry: null, reason: `${label} structure has not produced an aligned ${structureWord(direction)} entry yet.` };
  }
  if (!eventAligned && !sweepAligned) {
    return { entry: null, reason: `${label} has no aligned BOS, CHoCH, or liquidity sweep trigger yet.` };
  }

  const isBullish = direction === "BULLISH";
  const entryLow = Number(ltfSmc.entryRange?.low);
  const entryHigh = Number(ltfSmc.entryRange?.high);
  const stopLoss = Number(ltfSmc.stopLoss);
  const takeProfit1 = Number(ltfSmc.takeProfit1);
  const takeProfit2 = Number(ltfSmc.takeProfit2);
  const invalidationLevel = Number(ltfSmc.invalidationLevel);
  const entryMid = Number.isFinite(Number(ltfSmc.riskReward?.entry))
    ? Number(ltfSmc.riskReward.entry)
    : Number.isFinite(entryLow) && Number.isFinite(entryHigh)
      ? (entryLow + entryHigh) / 2
      : null;
  const risk = entryMid !== null && Number.isFinite(stopLoss) ? Math.abs(entryMid - stopLoss) : null;
  const stopBeyondStructure = Boolean(
    Number.isFinite(entryLow) &&
    Number.isFinite(entryHigh) &&
    Number.isFinite(stopLoss) &&
    Number.isFinite(invalidationLevel) &&
    (isBullish
      ? stopLoss < entryLow && stopLoss < invalidationLevel
      : stopLoss > entryHigh && stopLoss > invalidationLevel)
  );
  const ratioTp1 = risk > 0 && Number.isFinite(takeProfit1) ? Math.abs(takeProfit1 - entryMid) / risk : null;
  const ratioTp2 = risk > 0 && Number.isFinite(takeProfit2) ? Math.abs(takeProfit2 - entryMid) / risk : null;
  if (!stopBeyondStructure) {
    return { entry: null, reason: `The ${label} setup has no valid stop beyond structure.` };
  }
  if (!(ratioTp1 >= 2)) {
    return { entry: null, reason: `The ${label} setup offers only 1:${formatRatio(ratioTp1) ?? "?"} to TP1; 1:2 is required.` };
  }
  const htfTarget = range ? (isBullish ? range.high : range.low) : null;
  const htfTargetValid = Boolean(
    Number.isFinite(htfTarget) &&
    entryMid !== null &&
    (isBullish ? htfTarget > entryMid : htfTarget < entryMid)
  );
  const ratioToHtfTarget = htfTargetValid && risk > 0 ? Math.abs(htfTarget - entryMid) / risk : null;
  if (!htfTargetValid || !(ratioToHtfTarget >= 2)) {
    return { entry: null, reason: `The next HTF target is too close for a 1:2 aggressive ${structureWord(direction)} trade.` };
  }

  return {
    entry: {
      direction,
      timeframe: label,
      entryLow: roundPrice(entryLow, precision),
      entryHigh: roundPrice(entryHigh, precision),
      entry: roundPrice(entryMid, precision),
      stopLoss: roundPrice(stopLoss, precision),
      takeProfit1: roundPrice(takeProfit1, precision),
      takeProfit2: roundPrice(takeProfit2, precision),
      ratioTp1: formatRatio(ratioTp1),
      ratioTp2: formatRatio(ratioTp2),
      htfTarget: roundPrice(htfTarget, precision),
      ratioToHtfTarget: formatRatio(ratioToHtfTarget),
      trigger: eventAligned
        ? `${lastEvent.type || "BOS"} ${structureWord(lastEvent.direction)} at ${formatPrice(lastEvent.level, precision)}`
        : `Liquidity sweep ${ltfSweep.type === "SWEEP_HIGH" ? "above" : "below"} ${formatPrice(ltfSweep.level, precision)}`,
      sweep: ltfSweep
        ? {
          type: ltfSweep.type,
          direction: ltfSweep.direction,
          level: roundPrice(ltfSweep.level, precision),
          sweptAt: ltfSweep.sweptAt,
        }
        : null,
      perTradeRiskPercent: { min: 0.5, max: 1 },
      breakevenAfter: "TP1",
      note: `Aggressive early entry from the ${label} trigger while the higher-timeframe checklist still waits. Use reduced size inside the 0.5-1% risk budget; this is a manual trade and is not tracked by entry alerts.`,
    },
    reason: null,
  };
}

function buildPoiEntryPlan({ poi, direction, range, precision, label, atr = null }) {
  if (!poi || !direction) return null;
  const isBullish = direction === "BULLISH";
  const entryLow = Number(poi.low);
  const entryHigh = Number(poi.high);
  if (!Number.isFinite(entryLow) || !Number.isFinite(entryHigh) || entryHigh <= entryLow) return null;
  const entryMid = (entryLow + entryHigh) / 2;
  const tick = 10 ** -precision;
  const buffer = Math.max(
    (entryHigh - entryLow) * 0.1,
    tick * 2,
    Number.isFinite(Number(atr)) ? Number(atr) * 0.25 : 0
  );
  const stopLoss = isBullish ? entryLow - buffer : entryHigh + buffer;
  const invalidationLevel = isBullish ? entryLow : entryHigh;
  const risk = Math.abs(entryMid - stopLoss);
  if (!(risk > 0)) return null;
  const takeProfit1 = isBullish ? entryMid + 2 * risk : entryMid - 2 * risk;
  const takeProfit2 = isBullish ? entryMid + 3 * risk : entryMid - 3 * risk;
  const htfTarget = range ? (isBullish ? range.high : range.low) : null;
  const htfTargetValid = Boolean(
    Number.isFinite(htfTarget) &&
    (isBullish ? htfTarget > entryMid : htfTarget < entryMid)
  );
  const ratioToHtfTarget = htfTargetValid ? Math.abs(htfTarget - entryMid) / risk : null;
  if (!htfTargetValid || !(ratioToHtfTarget >= 2)) return null;
  const orderType = isBullish ? "BUY_LIMIT" : "SELL_LIMIT";
  return {
    source: poi.derivedFromEntry ? "ENTRY_POI" : "HTF_POI",
    direction,
    timeframe: label,
    entryLow: roundPrice(entryLow, precision),
    entryHigh: roundPrice(entryHigh, precision),
    entry: roundPrice(entryMid, precision),
    stopLoss: roundPrice(stopLoss, precision),
    takeProfit1: roundPrice(takeProfit1, precision),
    takeProfit2: roundPrice(takeProfit2, precision),
    ratioTp1: 2,
    ratioTp2: 3,
    htfTarget: roundPrice(htfTarget, precision),
    ratioToHtfTarget: formatRatio(ratioToHtfTarget),
    invalidationLevel: roundPrice(invalidationLevel, precision),
    invalidationRule: `Cancel the pending ${orderType} if a candle closes ${isBullish ? "below" : "above"} ${formatPrice(invalidationLevel, precision)} before entry fills. After entry, use the stop loss at ${formatPrice(stopLoss, precision)}.`,
    perTradeRiskPercent: { min: 0.5, max: 1 },
    breakevenAfter: "TP1",
    note: `Pending ${label} point-of-interest limit in the higher-timeframe ${structureWord(direction)} direction. It is not tracked by entry alerts until the top-down checklist confirms.`,
  };
}

export function analyzeTopDownCandles({
  timeframes = {},
  symbol,
  displaySymbol,
  entryResolution,
  resolutionLabels = {},
  newsRisk = null,
  analyzeTimeframe = analyzeSmcCandles,
} = {}) {
  const labels = { ...DEFAULT_RESOLUTION_LABELS, ...resolutionLabels };
  const labelFor = (resolution) => labels[resolution] || resolution;
  const precision = getPricePrecision(displaySymbol, symbol);
  const entryLabel = labelFor(entryResolution);

  const analyses = {};
  const resolutionsToAnalyze = HTF_RESOLUTIONS
    .concat(entryResolution, AGGRESSIVE_RESOLUTION)
    .filter((resolution, index, list) => resolution && list.indexOf(resolution) === index);
  for (const resolution of resolutionsToAnalyze) {
    const candles = timeframes[resolution];
    if (resolution !== entryResolution && (!Array.isArray(candles) || candles.length < 5)) continue;
    analyses[resolution] = analyzeTimeframe({
      candles: Array.isArray(candles) ? candles : [],
      symbol,
      displaySymbol,
      resolution,
      timeframeLabel: labelFor(resolution),
    });
  }
  analyses.entry = analyses[entryResolution];
  if (!analyses.entry) {
    analyses.entry = analyzeTimeframe({
      candles: Array.isArray(timeframes[entryResolution]) ? timeframes[entryResolution] : [],
      symbol,
      displaySymbol,
      resolution: entryResolution,
      timeframeLabel: entryLabel,
    });
  }

  const entryAnalysis = analyses.entry.analysis;
  const entrySmc = analyses.entry.smc || {};
  const entryStructure = getStructure(analyses.entry);
  const entryCandles = Array.isArray(timeframes[entryResolution]) ? timeframes[entryResolution] : [];
  const latestClose = Number(entryCandles[entryCandles.length - 1]?.close);
  const liquidityLevels = buildLiquidityMap({
    timeframes,
    entryResolution,
    precision,
    latestPrice: latestClose,
  });
  const referenceTimeMs = Number(entryCandles[entryCandles.length - 1]?.time) * 1000;
  const marketContext = buildMarketContext({
    candles: entryCandles,
    timeMs: Number.isFinite(referenceTimeMs) ? referenceTimeMs : Date.now(),
    precision,
  });

  const daily = analyses.D;
  const fourHour = analyses["240"];
  const dailyBias = daily ? getStructure(daily) : null;
  const fourHourBias = fourHour ? getStructure(fourHour) : null;

  let macroDirection = null;
  let macroStatus = "fail";
  let macroSummary = "Daily and 4H structure data are unavailable.";
  if (dailyBias && fourHourBias) {
    if (dailyBias === fourHourBias && dailyBias !== "RANGE") {
      macroDirection = dailyBias;
      macroStatus = "pass";
      macroSummary = `Daily and 4H structure are both ${structureWord(dailyBias)}.`;
    } else if (dailyBias === "RANGE" && fourHourBias === "RANGE") {
      macroSummary = "Daily and 4H structure are ranging; there is no directional macro bias.";
    } else if (dailyBias !== fourHourBias) {
      macroSummary = `Daily structure is ${structureWord(dailyBias)} while 4H structure is ${structureWord(fourHourBias)}; the higher timeframes conflict.`;
    } else {
      macroSummary = `Daily and 4H structure are both ${structureWord(fourHourBias)}, but the bias is not directional.`;
    }
  } else if (dailyBias || fourHourBias) {
    const availableBias = dailyBias !== "RANGE" ? dailyBias : fourHourBias !== "RANGE" ? fourHourBias : "RANGE";
    if (availableBias !== "RANGE") {
      macroDirection = availableBias;
      macroStatus = "warn";
      macroSummary = `${daily ? "Daily" : "4H"} structure is ${structureWord(availableBias)}, but the other HTF series is unavailable.`;
    }
  }

  const entrySweep = entrySmc.liquiditySweep || null;
  const fiveMinuteSweep = entryResolution === AGGRESSIVE_RESOLUTION
    ? entrySweep
    : analyses[AGGRESSIVE_RESOLUTION]?.smc?.liquiditySweep || null;
  const alignedSweeps = [
    entrySweep ? { ...entrySweep, resolution: entryResolution, label: entryLabel } : null,
    fiveMinuteSweep && entryResolution !== AGGRESSIVE_RESOLUTION
      ? { ...fiveMinuteSweep, resolution: AGGRESSIVE_RESOLUTION, label: labelFor(AGGRESSIVE_RESOLUTION) }
      : null,
  ].filter((sweep) => sweep && sweep.direction === macroDirection);
  alignedSweeps.sort((left, right) => Number(right.sweptAt) - Number(left.sweptAt));
  const alignedSweep = alignedSweeps[0] || null;

  const rangeCandles = Array.isArray(timeframes.D) && timeframes.D.length >= 5
    ? timeframes.D
    : Array.isArray(timeframes["240"]) && timeframes["240"].length >= 5
      ? timeframes["240"]
      : Array.isArray(timeframes["60"]) && timeframes["60"].length >= 5
        ? timeframes["60"]
        : entryCandles;
  const rangeSource = rangeCandles === timeframes.D
    ? "D"
    : rangeCandles === timeframes["240"]
      ? "240"
      : rangeCandles === timeframes["60"]
        ? "60"
        : entryResolution;
  const range = buildDealingRange(rangeCandles, 60);
  const rangeLabel = labelFor(rangeSource);
  const rangeZone = range ? (range.position <= 0.5 ? "DISCOUNT" : "PREMIUM") : null;
  const desiredZone = macroDirection === "BULLISH" ? "DISCOUNT" : macroDirection === "BEARISH" ? "PREMIUM" : null;

  let premiumStatus = "fail";
  let premiumSummary = "No dealing range is available to judge premium or discount.";
  if (range && macroDirection) {
    const aligned = macroDirection === "BULLISH" ? range.position <= 0.5 : range.position >= 0.5;
    premiumStatus = aligned ? (rangeSource === "D" ? "pass" : "warn") : "fail";
    premiumSummary = `Price ${formatPrice(range.close, precision)} sits at ${(range.position * 100).toFixed(0)}% of the ${rangeLabel} dealing range ${formatPrice(range.low, precision)} - ${formatPrice(range.high, precision)} (${rangeZone.toLowerCase()}). A ${structureWord(macroDirection)} setup is valid from the ${desiredZone.toLowerCase()} zone.`;
  } else if (range) {
    premiumSummary = `Price sits at ${(range.position * 100).toFixed(0)}% of the ${rangeLabel} dealing range; there is no macro bias to align it with.`;
  }

  const poi = macroDirection
    ? pickPoi({ analyses, direction: macroDirection, latestClose, equilibrium: range?.equilibrium })
    : null;
  let poiStatus = "fail";
  let poiSummary = "No 4H or 1H point of interest aligns with the higher-timeframe bias.";
  if (poi) {
    const poiLabel = poi.resolution === "entry" ? entryLabel : labelFor(poi.resolution);
    const fvgText = poi.hasFvgConfluence ? " with fair-value-gap confluence" : "";
    poiSummary = `${poiLabel} ${structureWord(macroDirection)} ${poi.kind.toLowerCase()} ${formatPrice(poi.low, precision)} - ${formatPrice(poi.high, precision)}${fvgText}.`;
    if (poi.derivedFromEntry) {
      poiStatus = "warn";
      poiSummary = `No fresh 4H or 1H order block was found; using the ${entryLabel} order block ${formatPrice(poi.low, precision)} - ${formatPrice(poi.high, precision)} as the point of interest.`;
    } else if (poi.inDiscount === false) {
      poiStatus = "warn";
      poiSummary += ` It is not inside the ${desiredZone.toLowerCase()} half of the dealing range.`;
    } else {
      poiStatus = "pass";
    }
  }

  const entryEvent = getLastEvent(entrySmc);
  const structureAligned = Boolean(macroDirection && entryStructure === macroDirection);
  const orderAligned = Boolean(
    macroDirection &&
    ((macroDirection === "BULLISH" && entrySmc.orderType === "BUY_LIMIT") ||
      (macroDirection === "BEARISH" && entrySmc.orderType === "SELL_LIMIT"))
  );
  const eventAligned = Boolean(entryEvent && entryEvent.direction === macroDirection);
  const sweepAligned = Boolean(alignedSweep);
  let confirmationStatus = "fail";
  if (macroDirection) {
    if (structureAligned && (orderAligned || eventAligned || sweepAligned)) confirmationStatus = "pass";
    else if (structureAligned || orderAligned || eventAligned || sweepAligned) confirmationStatus = "warn";
  }
  const eventText = entryEvent
    ? `${entryEvent.type || "BOS"} ${structureWord(entryEvent.direction)} at ${formatPrice(entryEvent.level, precision)}`
    : "no recent BOS or CHoCH";
  const sweepText = alignedSweep
    ? ` A ${alignedSweep.label} liquidity sweep ${alignedSweep.type === "SWEEP_HIGH" ? "above" : "below"} ${formatPrice(alignedSweep.level, precision)} supports the bias.`
    : "";
  const confirmationSummary = macroDirection
    ? `${entryLabel} structure is ${structureWord(entryStructure)} with ${eventText}.${sweepText} ${confirmationStatus === "pass" ? `This confirms the ${structureWord(macroDirection)} bias.` : `It does not fully confirm the ${structureWord(macroDirection)} bias yet.`}`
    : `${entryLabel} structure is ${structureWord(entryStructure)} with ${eventText}; there is no macro bias to confirm.`;

  const isBullish = macroDirection === "BULLISH";
  const entryLow = Number(entrySmc.entryRange?.low);
  const entryHigh = Number(entrySmc.entryRange?.high);
  const entryMid = Number.isFinite(Number(entrySmc.riskReward?.entry))
    ? Number(entrySmc.riskReward.entry)
    : Number.isFinite(entryLow) && Number.isFinite(entryHigh)
      ? (entryLow + entryHigh) / 2
      : null;
  const stopLoss = Number(entrySmc.stopLoss);
  const takeProfit1 = Number(entrySmc.takeProfit1);
  const takeProfit2 = Number(entrySmc.takeProfit2);
  const invalidationLevel = Number(entrySmc.invalidationLevel);
  const risk = entryMid !== null && Number.isFinite(stopLoss) ? Math.abs(entryMid - stopLoss) : null;
  const stopBeyondStructure = Boolean(
    macroDirection &&
    Number.isFinite(entryLow) &&
    Number.isFinite(entryHigh) &&
    Number.isFinite(stopLoss) &&
    Number.isFinite(invalidationLevel) &&
    (isBullish
      ? stopLoss < entryLow && stopLoss < invalidationLevel
      : stopLoss > entryHigh && stopLoss > invalidationLevel)
  );
  const ratioTp1 = risk > 0 && Number.isFinite(takeProfit1) ? Math.abs(takeProfit1 - entryMid) / risk : null;
  const ratioTp2 = risk > 0 && Number.isFinite(takeProfit2) ? Math.abs(takeProfit2 - entryMid) / risk : null;
  const htfTarget = range && macroDirection ? (isBullish ? range.high : range.low) : null;
  const htfTargetValid = Boolean(
    Number.isFinite(htfTarget) &&
    entryMid !== null &&
    (isBullish ? htfTarget > entryMid : htfTarget < entryMid)
  );
  const ratioToHtfTarget = htfTargetValid && risk > 0 ? Math.abs(htfTarget - entryMid) / risk : null;
  const riskRewardReady = ratioTp1 !== null && ratioTp1 >= 2;
  const targetReady = ratioToHtfTarget !== null && ratioToHtfTarget >= 2;

  let riskStatus = "fail";
  if (macroDirection && stopBeyondStructure && riskRewardReady && targetReady) {
    riskStatus = "pass";
  } else if (macroDirection && stopBeyondStructure && riskRewardReady) {
    riskStatus = "warn";
  }
  const atrValue = Number(marketContext.volatility.atr);
  const stopTightForVolatility = Boolean(
    macroDirection && risk > 0 && Number.isFinite(atrValue) && risk < atrValue
  );
  if (riskStatus === "pass" && stopTightForVolatility) riskStatus = "warn";
  const riskSummary = macroDirection && stopBeyondStructure && riskRewardReady
    ? `Risk 0.5-1% of the account. Stop ${formatPrice(stopLoss, precision)} sits beyond structure, TP1 ${formatPrice(takeProfit1, precision)} is ${formatRatio(ratioTp1)}R, and the next ${rangeLabel} target ${formatPrice(htfTarget, precision)} offers ${ratioToHtfTarget === null ? "no measurable" : `${formatRatio(ratioToHtfTarget)}R`}. Move the stop to breakeven after TP1.${stopTightForVolatility ? ` The stop is tighter than the ${formatPrice(atrValue, precision)} ATR; normal noise may take it out.` : ""}`
    : `No complete risk plan: a valid macro direction, stop beyond structure, TP1 of at least 1:2, and an opposing ${rangeLabel} target are required before risking 0.5-1%.`;

  const newsStatus = newsRisk?.status || "manual";
  const newsBlocked = newsStatus === "block";
  const newsDetail = newsRisk?.summary || "Check the economic calendar for rate decisions, CPI, NFP, and central-bank events before committing risk.";
  const checklist = [
    {
      id: "macro",
      label: "Daily and 4H structure align",
      critical: true,
      passed: macroStatus === "pass",
      detail: macroSummary,
    },
    {
      id: "premiumDiscount",
      label: `Price is in the HTF ${desiredZone ? desiredZone.toLowerCase() : "dealing range"}`,
      critical: true,
      passed: premiumStatus === "pass",
      detail: premiumSummary,
    },
    {
      id: "poi",
      label: "4H or 1H point of interest aligns",
      critical: true,
      passed: poiStatus === "pass",
      detail: poiSummary,
    },
    {
      id: "confirmation",
      label: "Entry-timeframe BOS or CHoCH confirms",
      critical: true,
      passed: confirmationStatus === "pass",
      detail: confirmationSummary,
    },
    {
      id: "risk",
      label: "Stop beyond structure with at least 1:2 RR",
      critical: true,
      passed: riskStatus === "pass",
      detail: riskSummary,
    },
    {
      id: "market",
      label: "Session and volatility support the setup",
      critical: false,
      manual: !(marketContext.session.quality !== "dead" && marketContext.volatility.regime === "normal"),
      passed: marketContext.session.quality !== "dead" && marketContext.volatility.regime === "normal" ? true : null,
      detail: `${marketContext.session.summary} ${marketContext.volatility.summary}`,
    },
    {
      id: "news",
      label: "No high-impact news before entry",
      critical: false,
      manual: newsStatus !== "clear" && newsStatus !== "block",
      passed: newsStatus === "clear" ? true : newsStatus === "block" ? false : null,
      detail: newsDetail,
    },
  ];
  const criticalItems = checklist.filter((item) => item.critical);
  const criticalPassed = criticalItems.filter((item) => item.passed).length;
  const scorePercent = Math.round((criticalPassed / criticalItems.length) * 100);
  const macroLayerFailed = macroStatus === "fail";
  let decision = "WAIT";
  if (macroLayerFailed) {
    decision = "NO TRADE";
  } else if (criticalItems.every((item) => item.passed)) {
    decision = "TRADE";
  }
  if (newsBlocked && decision === "TRADE") decision = "WAIT";
  const tradeable = decision === "TRADE";

  const marketBlocked = marketContext.session.quality === "dead" || marketContext.volatility.regime === "low";
  const marketBlockReason = marketContext.session.quality === "dead"
    ? "The market is closed or in the low-liquidity 21:00-22:00 UTC rollover hour; skip aggressive entries."
    : marketContext.volatility.regime === "low"
      ? "Volatility is too compressed for an aggressive entry right now."
      : null;
  const aggressive = decision === "WAIT" && !newsBlocked && !marketBlocked && premiumStatus !== "fail" && poiStatus !== "fail"
    ? buildAggressiveEntry({
      analyses,
      direction: macroDirection,
      range,
      precision,
      label: labelFor(AGGRESSIVE_RESOLUTION),
    })
    : { entry: null, reason: null };
  const aggressiveEntry = decision === "WAIT" ? aggressive.entry : null;
  const aggressiveEntryReason = decision === "WAIT" && !aggressiveEntry
    ? newsBlocked
      ? "A high-impact news window blocks the aggressive entry."
      : marketBlocked
        ? marketBlockReason
        : premiumStatus === "fail" || poiStatus === "fail"
          ? "The HTF premium/discount or point-of-interest filter blocks an aggressive entry."
          : aggressive.reason
    : null;

  const expectedOrderType = macroDirection === "BULLISH"
    ? "BUY_LIMIT"
    : macroDirection === "BEARISH"
      ? "SELL_LIMIT"
      : null;
  const ltfEntryAligned = Boolean(expectedOrderType && entrySmc.orderType === expectedOrderType);
  let pendingEntry = null;
  if (!tradeable && macroDirection && !ltfEntryAligned) {
    if (aggressiveEntry) {
      pendingEntry = { source: "5M_AGGRESSIVE", ...aggressiveEntry };
    } else if (poi) {
      pendingEntry = buildPoiEntryPlan({
        poi,
        direction: macroDirection,
        range,
        precision,
        label: poi.resolution === "entry" ? entryLabel : labelFor(poi.resolution),
        atr: marketContext.volatility.atr,
      });
    }
  }
  const entryLevels = !tradeable && !ltfEntryAligned
    ? pendingEntry
      ? {
        entryZone: formatPrice(pendingEntry.entry, precision),
        stopLoss: formatPrice(pendingEntry.stopLoss, precision),
        takeProfit1: formatPrice(pendingEntry.takeProfit1, precision),
        takeProfit2: formatPrice(pendingEntry.takeProfit2, precision),
      }
      : { entryZone: "", stopLoss: "", takeProfit1: "", takeProfit2: "" }
    : null;

  const failedLabels = criticalItems.filter((item) => !item.passed).map((item) => item.label.toLowerCase());
  if (newsBlocked) failedLabels.push("high-impact news window");
  const reviewStatus = decision === "TRADE" ? "pass" : decision === "WAIT" ? "warn" : "fail";
  const reviewSummary = decision === "TRADE"
    ? `All ${criticalItems.length} critical checks passed. Proceed with 0.5-1% risk, move the stop to breakeven after TP1, and journal the result.`
    : decision === "WAIT"
      ? `${criticalPassed}/${criticalItems.length} critical checks passed. Wait for: ${failedLabels.join(", ")}.`
      : `${criticalPassed}/${criticalItems.length} critical checks passed. Do not trade until daily and 4H structure align.`;

  const layers = [
    {
      id: "macro",
      title: "Layer 1 - Macro context",
      timeframe: `${labelFor("D")} / ${labelFor("240")}`,
      status: macroStatus,
      summary: macroSummary,
    },
    {
      id: "premiumDiscount",
      title: "Layer 2 - HTF structure & premium/discount",
      timeframe: rangeLabel,
      status: premiumStatus,
      summary: premiumSummary,
    },
    {
      id: "poi",
      title: "Layer 3 - 4H/1H point of interest",
      timeframe: poi ? (poi.resolution === "entry" ? entryLabel : labelFor(poi.resolution)) : "4H / 1H",
      status: poiStatus,
      summary: poiSummary,
    },
    {
      id: "confirmation",
      title: "Layer 4 - Entry confirmation",
      timeframe: entryLabel,
      status: confirmationStatus,
      summary: confirmationSummary,
    },
    {
      id: "risk",
      title: "Layer 5 - Risk management",
      timeframe: entryLabel,
      status: riskStatus,
      summary: riskSummary,
    },
    {
      id: "review",
      title: "Layer 6 - Review & checklist",
      timeframe: "All timeframes",
      status: reviewStatus,
      summary: reviewSummary,
    },
  ];

  const confidenceLabel = scorePercent >= 80 ? "High" : scorePercent >= 60 ? "Medium" : "Moderate";
  const confidence = tradeable ? `${confidenceLabel} (${scorePercent}%)` : `No trade (${scorePercent}% confluence)`;
  const trend = tradeable
    ? entryAnalysis.trend
    : decision === "NO TRADE"
      ? "Daily and 4H structure conflict - no directional trade"
      : `HTF ${structureWord(macroDirection)} bias - waiting for ${failedLabels.join(", ")}`;

  const keyLevels = [...(entryAnalysis.keyLevels || [])];
  const pushLevel = (value) => {
    if (value && !keyLevels.includes(value)) keyLevels.push(value);
  };
  if (range) {
    pushLevel(`${rangeLabel} range high ${formatPrice(range.high, precision)}`);
    pushLevel(`${rangeLabel} equilibrium ${formatPrice(range.equilibrium, precision)}`);
    pushLevel(`${rangeLabel} range low ${formatPrice(range.low, precision)}`);
  }
  if (poi) {
    const poiLabel = poi.resolution === "entry" ? entryLabel : labelFor(poi.resolution);
    pushLevel(`${poiLabel} ${poi.kind.toLowerCase()} ${formatPrice(poi.low, precision)} - ${formatPrice(poi.high, precision)}`);
  }
  if (alignedSweep) {
    pushLevel(`${alignedSweep.label} liquidity sweep ${alignedSweep.type === "SWEEP_HIGH" ? "above" : "below"} ${formatPrice(alignedSweep.level, precision)}`);
  }
  for (const level of liquidityLevels) {
    pushLevel(`${level.label} ${formatPrice(level.price, precision)}${level.swept ? " (swept)" : ""}`);
  }

  const patterns = [...(entryAnalysis.patterns || [])];
  if (rangeZone) patterns.push(rangeZone === "DISCOUNT" ? "HTF discount" : "HTF premium");
  if (alignedSweep) patterns.push(`${alignedSweep.label} liquidity sweep`);
  if (liquidityLevels.some((level) => level.swept)) patterns.push("HTF liquidity swept");
  if (marketContext.session.quality === "prime") patterns.push(`${marketContext.session.label} session`);
  if (marketContext.volatility.regime === "low") patterns.push("Low volatility");
  else if (marketContext.volatility.regime === "high") patterns.push("High volatility");
  if (newsBlocked) patterns.push("High-impact news window");
  else if (newsStatus === "warn") patterns.push("High-impact news approaching");
  patterns.push(`Top-down ${decision}`);
  const uniquePatterns = patterns.filter((pattern, index) => patterns.indexOf(pattern) === index);

  const pendingReasoning = pendingEntry
    ? ` The displayed entry is a pending ${structureWord(pendingEntry.direction)} plan from the ${pendingEntry.timeframe} ${pendingEntry.source === "5M_AGGRESSIVE" ? "aggressive trigger" : "point of interest"} that follows the HTF bias but is not confirmed yet and is not tracked by entry alerts.`
    : "";
  const topDownReasoning = tradeable
    ? `Top-down confluence: daily ${structureWord(dailyBias)}, 4H ${structureWord(fourHourBias)}, price in the HTF ${rangeZone.toLowerCase()}, an aligned ${entryLabel} confirmation, and at least 1:2 RR to the next ${rangeLabel} target.`
    : `Top-down ${decision.toLowerCase()}: ${failedLabels.length ? failedLabels.join(", ") : "insufficient multi-timeframe data"}.`;
  const reasoning = [entryAnalysis.reasoning, topDownReasoning].filter(Boolean).join(" ") + pendingReasoning;
  const sweepNearLevel = alignedSweep
    ? liquidityLevels.find((level) =>
      Math.abs(level.price - alignedSweep.level) <= Math.max(Math.abs(level.price) * 0.0005, 10 ** -precision)
    ) || null
    : null;

  const smc = {
    ...entrySmc,
    orderType: tradeable ? entrySmc.orderType : "NO_SETUP",
  };
  if (!tradeable) {
    smc.invalidationRule = `The top-down decision is ${decision}. Wait for an aligned daily, 4H, and entry-timeframe setup before risking 0.5-1% of the account.`;
  }

  const displayedRisk = pendingEntry
    ? {
      entry: pendingEntry.entry,
      stopLoss: pendingEntry.stopLoss,
      takeProfit1: pendingEntry.takeProfit1,
      takeProfit2: pendingEntry.takeProfit2,
      ratioTp1: formatRatio(pendingEntry.ratioTp1),
      ratioTp2: formatRatio(pendingEntry.ratioTp2),
      htfTarget: pendingEntry.htfTarget,
      ratioToHtfTarget: pendingEntry.ratioToHtfTarget,
    }
    : {
      entry: roundPrice(entryMid, precision),
      stopLoss: Number.isFinite(stopLoss) ? roundPrice(stopLoss, precision) : null,
      takeProfit1: Number.isFinite(takeProfit1) ? roundPrice(takeProfit1, precision) : null,
      takeProfit2: Number.isFinite(takeProfit2) ? roundPrice(takeProfit2, precision) : null,
      ratioTp1: formatRatio(ratioTp1),
      ratioTp2: formatRatio(ratioTp2),
      htfTarget: htfTargetValid ? roundPrice(htfTarget, precision) : null,
      ratioToHtfTarget: formatRatio(ratioToHtfTarget),
    };

  const analysis = {
    ...entryAnalysis,
    bias: tradeable ? macroDirection : "NEUTRAL",
    trend,
    confidence,
    entryZone: entryLevels ? entryLevels.entryZone : entryAnalysis.entryZone,
    stopLoss: entryLevels ? entryLevels.stopLoss : entryAnalysis.stopLoss,
    takeProfit1: entryLevels ? entryLevels.takeProfit1 : entryAnalysis.takeProfit1,
    takeProfit2: entryLevels ? entryLevels.takeProfit2 : entryAnalysis.takeProfit2,
    keyLevels,
    patterns: uniquePatterns,
    reasoning,
    smc,
    topDown: {
      decision,
      direction: macroDirection,
      entryResolution,
      score: {
        passed: criticalPassed,
        total: criticalItems.length,
        percent: scorePercent,
      },
      layers,
      checklist,
      timeframes: HTF_RESOLUTIONS
        .concat(entryResolution, analyses[AGGRESSIVE_RESOLUTION] ? [AGGRESSIVE_RESOLUTION] : [])
        .filter((resolution, index, list) => list.indexOf(resolution) === index)
        .map((resolution) => buildTimeframeSummary(
          resolution,
          labelFor(resolution),
          resolution === entryResolution ? analyses.entry : analyses[resolution]
        )),
      aggressiveEntry,
      aggressiveEntryReason,
      newsRisk: newsRisk
        ? {
          status: newsStatus,
          summary: newsDetail,
          event: newsRisk.event || null,
        }
        : null,
      liquiditySweep: alignedSweep
        ? {
          resolution: alignedSweep.resolution,
          label: alignedSweep.label,
          type: alignedSweep.type,
          direction: alignedSweep.direction,
          level: roundPrice(alignedSweep.level, precision),
          close: roundPrice(alignedSweep.close, precision),
          sweptAt: alignedSweep.sweptAt,
          nearLevel: sweepNearLevel?.label || null,
        }
        : null,
      liquidityLevels,
      pendingEntry,
      marketContext: {
        session: marketContext.session,
        volatility: marketContext.volatility,
      },
      dealingRange: range
        ? {
          resolution: rangeSource,
          label: rangeLabel,
          high: roundPrice(range.high, precision),
          low: roundPrice(range.low, precision),
          equilibrium: roundPrice(range.equilibrium, precision),
          close: roundPrice(range.close, precision),
          position: Number(range.position.toFixed(4)),
          zone: rangeZone,
        }
        : null,
      poi: poi
        ? {
          resolution: poi.resolution,
          label: poi.resolution === "entry" ? entryLabel : labelFor(poi.resolution),
          kind: poi.kind,
          low: roundPrice(poi.low, precision),
          high: roundPrice(poi.high, precision),
          inDiscount: poi.inDiscount,
          fvgConfluence: poi.hasFvgConfluence,
        }
        : null,
      risk: {
        perTradeRiskPercent: { min: 0.5, max: 1 },
        breakevenAfter: "TP1",
        ...displayedRisk,
      },
    },
  };

  return { analysis, smc, topDown: analysis.topDown };
}
